import bcrypt from "bcrypt";
import mongoose, { ClientSession } from "mongoose";
import { isIP } from "node:net";
import { getStudentInvitationRateLimitConfig } from "../config/student-invitation-rate-limit.config";
import StudentAccountLinkModel from "../models/student-account-link.model";
import StudentInvitationModel from "../models/student-invitation.model";
import StudentInvitationRedemptionModel, {
    StudentInvitationRedemptionDocument,
} from "../models/student-invitation-redemption.model";
import StudentModel from "../models/student.model";
import UserModel, { UserCapability } from "../models/user.model";
import WorkspaceModel from "../models/workspace.model";
import {
    BadRequestException,
    ConflictException,
    InternalServerException,
    NotFoundException,
    ServiceUnavailableException,
    TooManyRequestsException,
} from "../utils/app-error";
import {
    createStudentInvitationClaimToken,
    createStudentInvitationClaimTokenHash,
    createStudentInvitationEmailHash,
    createStudentInvitationOtp,
    createStudentInvitationOtpHash,
    createStudentInvitationRateLimitKeyHash,
    createStudentInvitationSecretHash,
    getStudentInvitationOtpLifetimeMs,
    matchesStudentInvitationHash,
} from "./student-invitation-otp.crypto";
import {
    mongoStudentInvitationRateLimiter,
    StudentInvitationRateLimiter,
    StudentInvitationRateLimitReservation,
} from "./student-invitation-rate-limit.service";
import {
    logSmtpConfigurationFailure,
    StudentInvitationEmailProvider,
    smtpStudentInvitationEmailProvider,
} from "./student-invitation-email.service";

const OTP_RESEND_COOLDOWN_MS = 60 * 1000;
const OTP_SEND_WINDOW_MS = 60 * 60 * 1000;
const OTP_SEND_LIMIT = 3;
const OTP_ATTEMPT_LIMIT = 5;

const getClientIp = (clientIp: string | undefined): string => {
    if (!clientIp || isIP(clientIp) === 0) {
        throw new ServiceUnavailableException(
            "Student verification rate limiting is temporarily unavailable"
        );
    }

    return clientIp;
};

const rateLimitExceeded = (): TooManyRequestsException =>
    new TooManyRequestsException(
        "Student invitation request limit reached; try again later"
    );

const getRateLimitConfig = () => {
    try {
        return getStudentInvitationRateLimitConfig();
    } catch (error) {
        console.error("Student verification rate limit configuration invalid", {
            stage: "rate_limit_configuration",
            errorName:
                error instanceof Error ? error.name : "UnknownError",
            ...(error instanceof Error ? { errorMessage: error.message } : {}),
        });
        throw new ServiceUnavailableException(
            "Student verification rate limiting is not configured correctly"
        );
    }
};

const reserveSharedRateLimits = async (
    limiter: StudentInvitationRateLimiter,
    subjectKey: string,
    ipKey: string,
    subjectLimit: number,
    ipLimit: number,
    windowMs: number
): Promise<{
    subject: StudentInvitationRateLimitReservation;
    ip: StudentInvitationRateLimitReservation;
}> => {
    const subject = await limiter.reserve(subjectKey, subjectLimit, windowMs);
    if (!subject) {
        throw rateLimitExceeded();
    }

    try {
        const ip = await limiter.reserve(ipKey, ipLimit, windowMs);
        if (!ip) {
            throw rateLimitExceeded();
        }

        return { subject, ip };
    } catch (error) {
        await limiter.release(subject);
        throw error;
    }
};

const releaseSharedRateLimits = async (
    limiter: StudentInvitationRateLimiter,
    reservations: StudentInvitationRateLimitReservation[]
): Promise<void> => {
    await Promise.all(
        reservations.map((reservation) => limiter.release(reservation))
    );
};

const isDuplicateKeyError = (error: unknown): boolean =>
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === 11000;

const invalidRedemption = (): ConflictException =>
    new ConflictException("Unable to continue this student invitation");

const logOtpDiagnostic = (
    level: "info" | "error",
    message: string,
    stage: string,
    requestId?: string,
    error?: unknown
): void => {
    const errorName =
        error instanceof Error && /^[A-Za-z][A-Za-z0-9]*$/.test(error.name)
            ? error.name
            : error
              ? "UnknownError"
              : undefined;
    const diagnostic = {
        provider: "SMTP",
        operation: "otp",
        stage,
        ...(requestId ? { requestId } : {}),
        ...(errorName ? { errorName } : {}),
    };

    if (level === "error") {
        console.error(message, diagnostic);
    } else {
        console.info(message, diagnostic);
    }
};

const isUsableState = (
    state: StudentInvitationRedemptionDocument["state"]
): boolean =>
    state === "claimed" ||
    state === "otp_pending" ||
    state === "otp_verified" ||
    state === "approved";

export const ensureActiveInvitationAndStudent = async (
    redemption: Pick<
        StudentInvitationRedemptionDocument,
        "invitationId" | "workspaceId" | "studentId"
    >,
    now: Date,
    session?: ClientSession
) => {
    const invitationQuery = StudentInvitationModel.findOne({
        _id: redemption.invitationId,
        workspaceId: redemption.workspaceId,
        studentId: redemption.studentId,
        revokedAt: null,
        consumedAt: null,
        expiresAt: { $gt: now },
    });
    const studentQuery = StudentModel.findOne({
        _id: redemption.studentId,
        workspaceId: redemption.workspaceId,
        status: "active",
    });
    const workspaceQuery = WorkspaceModel.findOne({
        _id: redemption.workspaceId,
        status: "active",
    });
    let invitation;
    let student;
    let workspace;
    if (session) {
        invitation = await invitationQuery.session(session);
        student = await studentQuery.session(session);
        workspace = await workspaceQuery.session(session);
    } else {
        [invitation, student, workspace] = await Promise.all([
            invitationQuery,
            studentQuery,
            workspaceQuery,
        ]);
    }

    if (!invitation || !student || !workspace) {
        throw invalidRedemption();
    }

    return { invitation, student };
};

const getRedemptionByToken = async (
    redemptionId: string,
    claimToken: string,
    states?: StudentInvitationRedemptionDocument["state"][]
) => {
    const filter = {
        _id: redemptionId,
        claimTokenHash: createStudentInvitationClaimTokenHash(claimToken),
        ...(states ? { state: { $in: states } } : {}),
    };
    const redemption = await StudentInvitationRedemptionModel.findOne(filter)
        .select("+verifiedEmailHash");

    if (!redemption || !isUsableState(redemption.state)) {
        throw invalidRedemption();
    }

    return redemption;
};

export interface StartedStudentInvitationRedemption {
    redemptionId: string;
    claimToken: string;
}

export const startStudentInvitationRedemptionService = async (
    invitationSecret: string,
    now: Date = new Date()
): Promise<StartedStudentInvitationRedemption> => {
    if (!/^[a-f0-9]{64}$/i.test(invitationSecret)) {
        throw invalidRedemption();
    }

    const secretHash = createStudentInvitationSecretHash(invitationSecret);
    const invitationQuery = StudentInvitationModel.findOne({
        secretHash,
        revokedAt: null,
        consumedAt: null,
        expiresAt: { $gt: now },
    }).select("+secretHash");
    const invitation = await invitationQuery;

    if (
        !invitation ||
        !matchesStudentInvitationHash(invitation.secretHash, secretHash)
    ) {
        throw invalidRedemption();
    }

    const student = await StudentModel.findOne({
        _id: invitation.studentId,
        workspaceId: invitation.workspaceId,
        status: "active",
    });
    if (!student) {
        throw invalidRedemption();
    }

    const claimToken = createStudentInvitationClaimToken();
    try {
        const redemption = await StudentInvitationRedemptionModel.create({
            invitationId: invitation._id,
            workspaceId: invitation.workspaceId,
            studentId: invitation.studentId,
            claimTokenHash: createStudentInvitationClaimTokenHash(claimToken),
            state: "claimed",
            otpStatus: "none",
        });

        return {
            redemptionId: redemption._id.toString(),
            claimToken,
        };
    } catch (error) {
        if (isDuplicateKeyError(error)) {
            throw invalidRedemption();
        }

        throw error;
    }
};

export const requestStudentInvitationOtpService = async (
    redemptionId: string,
    claimToken: string,
    clientIp: string | undefined,
    provider: StudentInvitationEmailProvider =
        smtpStudentInvitationEmailProvider,
    now: Date = new Date(),
    limiter: StudentInvitationRateLimiter = mongoStudentInvitationRateLimiter,
    requestId?: string
): Promise<void> => {
    logOtpDiagnostic(
        "info",
        "Student invitation OTP attempt started",
        "service_started",
        requestId
    );

    if (!provider.available) {
        logSmtpConfigurationFailure(
            provider,
            "otp",
            requestId,
            new Error("SMTP environment configuration is incomplete or invalid")
        );
        throw new ServiceUnavailableException(
            "Student email delivery configuration is incomplete or invalid. Check the SMTP environment variables."
        );
    }

    const prepareOtp = async () => {
        const ip = getClientIp(clientIp);
        const rateLimitConfig = getRateLimitConfig();
        const redemption = await getRedemptionByToken(
            redemptionId,
            claimToken,
            ["claimed", "otp_pending"]
        );
        const { student } = await ensureActiveInvitationAndStudent(
            redemption,
            now
        );
        const recipient = student.email?.trim().toLowerCase();
        if (!recipient) {
            throw new BadRequestException(
                "Unable to continue. Ask your teacher to review the Student email on record."
            );
        }

        const otp = createStudentInvitationOtp();
        const otpHash = createStudentInvitationOtpHash(redemptionId, otp);
        const otpEmailHash = createStudentInvitationEmailHash(recipient);
        const expiresAt = new Date(
            now.getTime() + getStudentInvitationOtpLifetimeMs()
        );
        const oneHourAgo = new Date(now.getTime() - OTP_SEND_WINDOW_MS);
        const cooldownBefore = new Date(
            now.getTime() - OTP_RESEND_COOLDOWN_MS
        );
        const sentTimes = { $ifNull: ["$otpSendTimes", []] };
        const recentSentTimes = {
            $filter: {
                input: sentTimes,
                as: "sentAt",
                cond: { $gt: ["$$sentAt", oneHourAgo] },
            },
        };
        const subjectKey = createStudentInvitationRateLimitKeyHash(
            "subject-send",
            `${student._id.toString()}:${recipient}`
        );
        const ipKey = createStudentInvitationRateLimitKeyHash("ip-send", ip);
        const sharedReservations = await reserveSharedRateLimits(
            limiter,
            subjectKey,
            ipKey,
            rateLimitConfig.sendsPerStudentEmail,
            rateLimitConfig.sendsPerIp,
            rateLimitConfig.windowMs
        );

        let reserved: StudentInvitationRedemptionDocument | null;
        try {
            reserved = await StudentInvitationRedemptionModel.findOneAndUpdate(
                {
                    _id: redemption._id,
                    claimTokenHash:
                        createStudentInvitationClaimTokenHash(claimToken),
                    state: { $in: ["claimed", "otp_pending"] },
                    $expr: {
                        $and: [
                            {
                                $lt: [
                                    { $size: recentSentTimes },
                                    OTP_SEND_LIMIT,
                                ],
                            },
                            {
                                $or: [
                                    { $eq: [{ $size: sentTimes }, 0] },
                                    {
                                        $lte: [
                                            { $arrayElemAt: [sentTimes, -1] },
                                            cooldownBefore,
                                        ],
                                    },
                                ],
                            },
                        ],
                    },
                },
                {
                    $set: {
                        state: "otp_pending",
                        otpStatus: "sending",
                        otpHash,
                        otpEmailHash,
                        otpExpiresAt: expiresAt,
                        otpAttempts: 0,
                        otpVerifiedAt: null,
                        verifiedEmailHash: null,
                        updatedAt: now,
                    },
                    $inc: { otpChallengeVersion: 1 },
                    $push: {
                        otpSendTimes: {
                            $each: [now],
                            $slice: -10,
                        },
                    },
                },
                { returnDocument: "after" }
            ).select("+otpHash +otpEmailHash +claimTokenHash");
        } catch (error) {
            await releaseSharedRateLimits(limiter, [
                sharedReservations.subject,
                sharedReservations.ip,
            ]);
            throw error;
        }

        if (!reserved) {
            await releaseSharedRateLimits(limiter, [
                sharedReservations.subject,
                sharedReservations.ip,
            ]);
            throw invalidRedemption();
        }

        return {
            recipient,
            otp,
            expiresAt,
            reserved,
            challengeVersion: reserved.otpChallengeVersion,
        };
    };

    let preparedOtp: Awaited<ReturnType<typeof prepareOtp>>;
    try {
        preparedOtp = await prepareOtp();
    } catch (error) {
        logOtpDiagnostic(
            "error",
            "Student invitation OTP failed before SMTP provider",
            "before_smtp_provider",
            requestId,
            error
        );
        throw error;
    }

    const { recipient, otp, expiresAt, reserved, challengeVersion } =
        preparedOtp;
    try {
        await provider.sendOtpEmail(
            {
                recipient,
                code: otp,
                expiresAt,
            },
            requestId
        );
        logOtpDiagnostic(
            "info",
            "Student invitation OTP accepted by SMTP provider",
            "smtp_send_succeeded",
            requestId
        );
    } catch (error) {
        logOtpDiagnostic(
            "error",
            "Student invitation OTP SMTP provider failed",
            "smtp_provider_failure",
            requestId,
            error
        );
        try {
            await StudentInvitationRedemptionModel.findOneAndUpdate(
                {
                    _id: reserved._id,
                    otpChallengeVersion: challengeVersion,
                    otpStatus: "sending",
                },
                {
                    $set: {
                        otpStatus: "failed",
                        otpHash: null,
                        otpEmailHash: null,
                        updatedAt: new Date(),
                    },
                },
                { returnDocument: "after" }
            );
        } catch (cleanupError) {
            logOtpDiagnostic(
                "error",
                "Student invitation OTP failure cleanup failed",
                "otp_failure_cleanup",
                requestId,
                cleanupError
            );
            throw cleanupError;
        }
        const unavailable = new ServiceUnavailableException(
            "Student verification email could not be delivered"
        );
        throw unavailable;
    }

    try {
        const delivered = await StudentInvitationRedemptionModel.findOneAndUpdate(
            {
                _id: reserved._id,
                otpChallengeVersion: challengeVersion,
                otpStatus: "sending",
            },
            { $set: { otpStatus: "sent", updatedAt: new Date() } },
            { returnDocument: "after" }
        );

        if (!delivered) {
            throw invalidRedemption();
        }
    } catch (error) {
        logOtpDiagnostic(
            "error",
            "Student invitation OTP failed after SMTP provider",
            "after_smtp_provider",
            requestId,
            error
        );
        throw error;
    }

    logOtpDiagnostic(
        "info",
        "Student invitation OTP challenge marked sent",
        "otp_request_succeeded",
        requestId
    );
};

export const verifyStudentInvitationOtpService = async (
    redemptionId: string,
    claimToken: string,
    submittedOtp: string,
    clientIp: string | undefined,
    now: Date = new Date(),
    limiter: StudentInvitationRateLimiter = mongoStudentInvitationRateLimiter
): Promise<void> => {
    const ip = getClientIp(clientIp);
    const rateLimitConfig = getRateLimitConfig();
    const redemption = await getRedemptionByToken(
        redemptionId,
        claimToken,
        ["otp_pending"]
    );
    if (
        redemption.otpStatus !== "sent" ||
        !redemption.otpExpiresAt ||
        redemption.otpExpiresAt <= now
    ) {
        throw invalidRedemption();
    }

    const { student } = await ensureActiveInvitationAndStudent(
        redemption,
        now
    );
    const recipient = student.email?.trim().toLowerCase();
    if (!recipient) {
        throw invalidRedemption();
    }

    const subjectKey = createStudentInvitationRateLimitKeyHash(
        "subject-verification",
        `${student._id.toString()}:${recipient}`
    );
    const ipKey = createStudentInvitationRateLimitKeyHash(
        "ip-verification",
        ip
    );
    const sharedReservations = await reserveSharedRateLimits(
        limiter,
        subjectKey,
        ipKey,
        rateLimitConfig.verificationFailuresPerStudentEmail,
        rateLimitConfig.verificationAttemptsPerIp,
        rateLimitConfig.windowMs
    );
    let keepSubjectReservation = false;
    let keepIpReservation = false;

    try {
        const attempt = await StudentInvitationRedemptionModel.findOneAndUpdate(
            {
                _id: redemptionId,
                claimTokenHash:
                    createStudentInvitationClaimTokenHash(claimToken),
                state: "otp_pending",
                otpStatus: "sent",
                otpExpiresAt: { $gt: now },
                otpAttempts: { $lt: OTP_ATTEMPT_LIMIT },
            },
            { $inc: { otpAttempts: 1 }, $set: { updatedAt: now } },
            { returnDocument: "after" }
        ).select("+otpHash +otpEmailHash +claimTokenHash");

        if (!attempt?.otpHash || !attempt.otpEmailHash) {
            throw invalidRedemption();
        }

        keepIpReservation = true;
        const expectedOtpHash = createStudentInvitationOtpHash(
            redemptionId,
            submittedOtp
        );
        const otpMatches = matchesStudentInvitationHash(
            attempt.otpHash,
            expectedOtpHash
        );

        if (!otpMatches) {
            keepSubjectReservation = true;
            if (attempt.otpAttempts >= OTP_ATTEMPT_LIMIT) {
                await StudentInvitationRedemptionModel.findOneAndUpdate(
                    {
                        _id: attempt._id,
                        claimTokenHash:
                            createStudentInvitationClaimTokenHash(claimToken),
                        otpChallengeVersion: attempt.otpChallengeVersion,
                        otpStatus: "sent",
                        otpAttempts: { $gte: OTP_ATTEMPT_LIMIT },
                    },
                    {
                        $set: {
                            otpStatus: "locked",
                            otpHash: null,
                            otpEmailHash: null,
                            updatedAt: now,
                        },
                    }
                );
            }
            throw new BadRequestException("Unable to verify this code");
        }

        const { student: currentStudent } =
            await ensureActiveInvitationAndStudent(attempt, now);
        const currentEmailHash = currentStudent.email
            ? createStudentInvitationEmailHash(currentStudent.email)
            : "";
        if (
            !matchesStudentInvitationHash(
                attempt.otpEmailHash,
                currentEmailHash
            )
        ) {
            await StudentInvitationRedemptionModel.findOneAndUpdate(
                {
                    _id: attempt._id,
                    claimTokenHash:
                        createStudentInvitationClaimTokenHash(claimToken),
                    otpChallengeVersion: attempt.otpChallengeVersion,
                    otpStatus: "sent",
                },
                {
                    $set: {
                        state: "claimed",
                        otpStatus: "failed",
                        otpHash: null,
                        otpEmailHash: null,
                        otpExpiresAt: null,
                        otpAttempts: 0,
                        updatedAt: now,
                    },
                }
            );
            throw invalidRedemption();
        }

        const verified = await StudentInvitationRedemptionModel.findOneAndUpdate(
            {
                _id: attempt._id,
                claimTokenHash:
                    createStudentInvitationClaimTokenHash(claimToken),
                state: "otp_pending",
                otpStatus: "sent",
                otpChallengeVersion: attempt.otpChallengeVersion,
                otpExpiresAt: { $gt: now },
                otpAttempts: attempt.otpAttempts,
            },
            {
                $set: {
                    state: "otp_verified",
                    otpStatus: "verified",
                    otpHash: null,
                    verifiedEmailHash: attempt.otpEmailHash,
                    otpVerifiedAt: now,
                    updatedAt: now,
                },
            },
            { returnDocument: "after" }
        );

        if (!verified) {
            throw invalidRedemption();
        }
    } finally {
        const reservationsToRelease = [
            ...(!keepSubjectReservation
                ? [sharedReservations.subject]
                : []),
            ...(!keepIpReservation ? [sharedReservations.ip] : []),
        ];
        if (reservationsToRelease.length > 0) {
            await releaseSharedRateLimits(limiter, reservationsToRelease);
        }
    }
};

export const finalizeStudentInvitationRedemption = async (
    redemption: StudentInvitationRedemptionDocument,
    session: ClientSession,
    now: Date
): Promise<void> => {
    if (
        redemption.state !== "approved" ||
        !redemption.userId ||
        !redemption.otpVerifiedAt ||
        redemption.otpStatus !== "verified" ||
        !redemption.verifiedEmailHash
    ) {
        throw invalidRedemption();
    }

    const { invitation, student } = await ensureActiveInvitationAndStudent(
        redemption,
        now,
        session
    );
    const email = student.email?.trim().toLowerCase();
    if (
        !email ||
        !matchesStudentInvitationHash(
            redemption.verifiedEmailHash,
            createStudentInvitationEmailHash(email)
        )
    ) {
        throw invalidRedemption();
    }

    const userQuery = UserModel.findOne({
        _id: redemption.userId,
        email,
        status: "active",
    });
    const user = await userQuery.session(session);
    if (!user) {
        throw invalidRedemption();
    }

    const capabilities: UserCapability[] =
        user.capabilities === undefined
            ? ["teacher", "student"]
            : Array.from(new Set([...user.capabilities, "student"]));
    if (
        user.capabilities === undefined ||
        !user.capabilities.includes("student")
    ) {
        user.capabilities = capabilities;
        await user.save({ session });
    }

    await StudentAccountLinkModel.create(
        [
            {
                userId: user._id,
                workspaceId: redemption.workspaceId,
                studentId: redemption.studentId,
                status: "active",
            },
        ],
        { session }
    );

    const consumedInvitation = await StudentInvitationModel.findOneAndUpdate(
        {
            _id: invitation._id,
            workspaceId: redemption.workspaceId,
            revokedAt: null,
            consumedAt: null,
            expiresAt: { $gt: now },
        },
        { $set: { consumedAt: now, updatedAt: now } },
        { session, returnDocument: "after" }
    );
    if (!consumedInvitation) {
        throw invalidRedemption();
    }

    const consumedRedemption =
        await StudentInvitationRedemptionModel.findOneAndUpdate(
            {
                _id: redemption._id,
                workspaceId: redemption.workspaceId,
                state: "approved",
                userId: user._id,
                otpVerifiedAt: { $ne: null },
            },
            {
                $set: {
                    state: "consumed",
                    otpHash: null,
                    otpEmailHash: null,
                    verifiedEmailHash: null,
                    updatedAt: now,
                },
            },
            { session, returnDocument: "after" }
        );
    if (!consumedRedemption) {
        throw invalidRedemption();
    }
};

export const bindStudentInvitationToExistingAccountService = async (
    redemptionId: string,
    claimToken: string,
    authenticatedUserId: string
): Promise<"pending_approval" | "active"> => {
    const session = await mongoose.startSession();
    const now = new Date();
    let accessState: "pending_approval" | "active" = "pending_approval";
    try {
        await session.withTransaction(async () => {
            const query = StudentInvitationRedemptionModel.findOne({
                _id: redemptionId,
                claimTokenHash:
                    createStudentInvitationClaimTokenHash(claimToken),
                state: { $in: ["claimed", "otp_pending", "otp_verified", "approved"] },
            }).select("+verifiedEmailHash");
            const redemption = await query.session(session);
            if (!redemption) {
                throw invalidRedemption();
            }

            const userQuery = UserModel.findById(authenticatedUserId);
            const user = await userQuery.session(session);
            if (!user || user.status !== "active") {
                throw invalidRedemption();
            }

            const { student } = await ensureActiveInvitationAndStudent(
                redemption,
                now,
                session
            );
            const email = student.email?.trim().toLowerCase();
            if (!email || email !== user.email.trim().toLowerCase()) {
                throw new BadRequestException(
                    "Unable to continue this student invitation"
                );
            }

            if (
                redemption.userId &&
                redemption.userId.toString() !== authenticatedUserId
            ) {
                throw invalidRedemption();
            }

            if (!redemption.userId) {
                const bound =
                    await StudentInvitationRedemptionModel.findOneAndUpdate(
                        {
                            _id: redemption._id,
                            claimTokenHash:
                                createStudentInvitationClaimTokenHash(
                                    claimToken
                                ),
                            userId: null,
                            state: {
                                $in: [
                                    "claimed",
                                    "otp_pending",
                                    "otp_verified",
                                    "approved",
                                ],
                            },
                        },
                        {
                            $set: {
                                userId: user._id,
                                updatedAt: now,
                            },
                        },
                        { session, returnDocument: "after" }
                    );
                if (!bound) {
                    throw invalidRedemption();
                }
                Object.assign(redemption, bound.toObject());
            }

            if (redemption.state === "approved") {
                await finalizeStudentInvitationRedemption(
                    redemption,
                    session,
                    now
                );
                accessState = "active";
            }
        });
        return accessState;
    } catch (error) {
        if (isDuplicateKeyError(error)) {
            throw invalidRedemption();
        }
        throw error;
    } finally {
        await session.endSession();
    }
};

export const completeStudentInvitationRegistrationService = async (
    redemptionId: string,
    claimToken: string,
    password: string
): Promise<"pending_approval" | "active"> => {
    const preflight = await getRedemptionByToken(
        redemptionId,
        claimToken,
        ["otp_verified", "approved"]
    );
    if (preflight.userId || !preflight.otpVerifiedAt) {
        throw invalidRedemption();
    }
    const { student } = await ensureActiveInvitationAndStudent(
        preflight,
        new Date()
    );
    const email = student.email?.trim().toLowerCase();
    if (
        !email ||
        !preflight.verifiedEmailHash ||
        !matchesStudentInvitationHash(
            preflight.verifiedEmailHash,
            createStudentInvitationEmailHash(email)
        )
    ) {
        throw invalidRedemption();
    }

    const passwordHash = await bcrypt.hash(password, 12);
    const session = await mongoose.startSession();
    const now = new Date();
    let accessState: "pending_approval" | "active" = "pending_approval";
    try {
        await session.withTransaction(async () => {
            const redemptionQuery = StudentInvitationRedemptionModel.findOne({
                _id: redemptionId,
                claimTokenHash:
                    createStudentInvitationClaimTokenHash(claimToken),
                userId: null,
                state: { $in: ["otp_verified", "approved"] },
                otpStatus: "verified",
                otpVerifiedAt: { $ne: null },
            }).select("+verifiedEmailHash");
            const redemption = await redemptionQuery.session(session);
            if (!redemption || !redemption.verifiedEmailHash) {
                throw invalidRedemption();
            }

            const { student: currentStudent } =
                await ensureActiveInvitationAndStudent(
                    redemption,
                    now,
                    session
                );
            const currentEmail = currentStudent.email?.trim().toLowerCase();
            if (
                !currentEmail ||
                !matchesStudentInvitationHash(
                    redemption.verifiedEmailHash,
                    createStudentInvitationEmailHash(currentEmail)
                )
            ) {
                throw invalidRedemption();
            }

            const [user] = await UserModel.create(
                [
                    {
                        name: currentStudent.name,
                        email: currentEmail,
                        passwordHash,
                        capabilities: ["student"],
                        status: "active",
                    },
                ],
                { session }
            );
            if (!user) {
                throw new InternalServerException();
            }

            const bound =
                await StudentInvitationRedemptionModel.findOneAndUpdate(
                    {
                        _id: redemption._id,
                        userId: null,
                        state: { $in: ["otp_verified", "approved"] },
                        otpStatus: "verified",
                    },
                    {
                        $set: {
                            userId: user._id,
                            updatedAt: now,
                        },
                    },
                    { session, returnDocument: "after" }
                ).select("+verifiedEmailHash");
            if (!bound) {
                throw invalidRedemption();
            }

            if (bound.state === "approved") {
                await finalizeStudentInvitationRedemption(
                    bound,
                    session,
                    now
                );
                accessState = "active";
            }
        });
        return accessState;
    } catch (error) {
        if (isDuplicateKeyError(error)) {
            throw invalidRedemption();
        }
        throw error;
    } finally {
        await session.endSession();
    }
};

export const getStudentInvitationRedemptionStateService = async (
    redemptionId: string,
    claimToken: string
): Promise<Pick<
    StudentInvitationRedemptionDocument,
    "state" | "otpStatus" | "otpVerifiedAt"
>> => {
    const redemption = await StudentInvitationRedemptionModel.findOne({
        _id: redemptionId,
        claimTokenHash: createStudentInvitationClaimTokenHash(claimToken),
    }).select("state otpStatus otpVerifiedAt");

    if (!redemption) {
        throw new NotFoundException("Student invitation redemption not found");
    }

    return redemption;
};
