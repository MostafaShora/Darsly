import { createHash, randomBytes } from "node:crypto";
import { Types } from "mongoose";
import StudentInvitationModel, {
    StudentInvitationDocument,
} from "../models/student-invitation.model";
import StudentModel from "../models/student.model";
import { ConflictException, NotFoundException } from "../utils/app-error";
import { createPaginationMetadata } from "../utils/pagination";
import WorkspaceModel from "../models/workspace.model";
import {
    smtpStudentInvitationEmailProvider,
    logSmtpConfigurationFailure,
    StudentInvitationEmailProvider,
} from "./student-invitation-email.service";
import { createStudentInvitationSecretHash, matchesStudentInvitationHash } from "./student-invitation-otp.crypto";
import { assertValidObjectId } from "./workspace-access.service";
import {
    StudentInvitationListQuery,
} from "../validators/student-invitation.validation";

const INVITATION_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;

const isDuplicateKeyError = (error: unknown): boolean =>
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === 11000;

export interface CreatedStudentInvitation {
    invitation: StudentInvitationDocument;
    invitationSecret: string | null;
    reused: boolean;
}

export interface SentStudentInvitationEmail {
    delivered: true;
}

export const sendStudentInvitationEmailService = async (
    workspaceId: Types.ObjectId,
    invitationId: string,
    invitationSecret: string,
    registrationUrl: string | undefined,
    provider: StudentInvitationEmailProvider =
        smtpStudentInvitationEmailProvider,
    requestId?: string
): Promise<SentStudentInvitationEmail> => {
    if (!provider.available) {
        logSmtpConfigurationFailure(
            provider,
            "invitation",
            requestId,
            new Error("SMTP environment configuration is incomplete or invalid")
        );
        throw new ConflictException(
            "Student invitation email delivery is not configured"
        );
    }
    if (!provider.sendInvitationEmail) {
        throw new ConflictException(
            "Student invitation email delivery is not supported"
        );
    }

    assertValidObjectId(invitationId, "invitation ID");
    if (!/^[a-f0-9]{64}$/i.test(invitationSecret)) {
        throw new ConflictException("Invitation secret is invalid");
    }

    const now = new Date();
    const secretHash = createStudentInvitationSecretHash(invitationSecret);
    const invitation = await StudentInvitationModel.findOne({
        _id: invitationId,
        workspaceId,
        revokedAt: null,
        consumedAt: null,
        expiresAt: { $gt: now },
        secretHash,
    }).select("+secretHash");

    if (
        !invitation ||
        !matchesStudentInvitationHash(invitation.secretHash, secretHash)
    ) {
        throw new ConflictException(
            "The invitation secret is unavailable or no longer active"
        );
    }

    const [student, workspace] = await Promise.all([
        StudentModel.findOne({
            _id: invitation.studentId,
            workspaceId,
            status: "active",
        }),
        WorkspaceModel.findOne({
            _id: workspaceId,
            status: "active",
        }),
    ]);

    const recipient = student?.email?.trim().toLowerCase();
    if (!student || !workspace || !recipient) {
        throw new ConflictException(
            "A valid active student and workspace are required"
        );
    }

    const origin = registrationUrl
        ? new URL(registrationUrl).origin
        : process.env.FRONTEND_ORIGIN?.trim();
    let appBaseUrl = origin || "http://localhost:4200";
    try {
        appBaseUrl = new URL(appBaseUrl).origin;
    } catch {
        appBaseUrl = "http://localhost:4200";
    }
    const url = `${appBaseUrl}/sign-up/student?secret=${encodeURIComponent(invitationSecret)}`;

    await provider.sendInvitationEmail({
        recipient,
        studentName: student.name,
        workspaceName: workspace.name,
        registrationUrl: url,
        expiresAt: invitation.expiresAt,
    }, requestId);

    return { delivered: true };
};

export const createStudentInvitationService = async (
    workspaceId: Types.ObjectId,
    creatorUserId: string,
    studentId: string,
    replaceActive = false
): Promise<CreatedStudentInvitation> => {
    assertValidObjectId(studentId, "student ID");

    const student = await StudentModel.findOne({
        _id: studentId,
        workspaceId,
        status: "active",
    });

    if (!student) {
        throw new NotFoundException("Student not found");
    }

    if (!student.email?.trim()) {
        throw new ConflictException(
            "A valid student email is required before creating an invitation"
        );
    }

    const now = new Date();
    const activeInvitation = await StudentInvitationModel.findOne({
        workspaceId,
        studentId: new Types.ObjectId(studentId),
        revokedAt: null,
        consumedAt: null,
        expiresAt: { $gt: now },
    });

    if (activeInvitation) {
        if (replaceActive) {
            const revoked = await StudentInvitationModel.findOneAndUpdate(
                {
                    _id: activeInvitation._id,
                    workspaceId,
                    revokedAt: null,
                    consumedAt: null,
                    expiresAt: { $gt: now },
                },
                {
                    $set: {
                        revokedAt: now,
                        revokedBy: new Types.ObjectId(creatorUserId),
                    },
                },
                { returnDocument: "after" }
            );
            if (!revoked) {
                throw new ConflictException("Unable to replace active invitation");
            }
        } else {
        return {
            invitation: activeInvitation,
            invitationSecret: null,
            reused: true,
        };
        }
    }

    const createdAt = new Date();
    const expiresAt = new Date(
        createdAt.getTime() + INVITATION_LIFETIME_MS
    );
    const invitationSecret = randomBytes(32).toString("hex");
    const secretHash = createHash("sha256")
        .update(invitationSecret, "utf8")
        .digest("hex");

    try {
        const [invitation] = await StudentInvitationModel.create([
            {
                workspaceId,
                studentId: new Types.ObjectId(studentId),
                secretHash,
                createdBy: new Types.ObjectId(creatorUserId),
                expiresAt,
                revokedAt: null,
                revokedBy: null,
                createdAt,
                updatedAt: createdAt,
            },
        ]);

        return { invitation, invitationSecret, reused: false };
    } catch (error) {
        if (isDuplicateKeyError(error)) {
            throw new ConflictException("Unable to create invitation");
        }

        throw error;
    }
};

export const listStudentInvitationsService = async (
    workspaceId: Types.ObjectId,
    query: StudentInvitationListQuery
) => {
    const filter = {
        workspaceId,
        ...(query.studentId
            ? { studentId: new Types.ObjectId(query.studentId) }
            : {}),
    };
    const skip = (query.page - 1) * query.pageSize;
    const [items, totalItems] = await Promise.all([
        StudentInvitationModel.find(filter)
            .sort({ createdAt: -1, _id: -1 })
            .skip(skip)
            .limit(query.pageSize),
        StudentInvitationModel.countDocuments(filter),
    ]);

    return {
        items,
        pagination: createPaginationMetadata(
            query.page,
            query.pageSize,
            totalItems
        ),
    };
};

export const getStudentInvitationService = async (
    workspaceId: Types.ObjectId,
    invitationId: string
): Promise<StudentInvitationDocument> => {
    const invitation = await StudentInvitationModel.findOne({
        _id: invitationId,
        workspaceId,
    });

    if (!invitation) {
        throw new NotFoundException("Invitation not found");
    }

    return invitation;
};

export const revokeStudentInvitationService = async (
    workspaceId: Types.ObjectId,
    invitationId: string,
    revokingUserId: string
): Promise<StudentInvitationDocument> => {
    const now = new Date();
    const invitation = await StudentInvitationModel.findOneAndUpdate(
        {
            _id: invitationId,
            workspaceId,
            revokedAt: null,
            consumedAt: null,
            expiresAt: { $gt: now },
        },
        {
            $set: {
                revokedAt: now,
                revokedBy: new Types.ObjectId(revokingUserId),
            },
        },
        {
            returnDocument: "after",
            runValidators: true,
        }
    );

    if (invitation) {
        return invitation;
    }

    const existing = await StudentInvitationModel.findOne({
        _id: invitationId,
        workspaceId,
    });

    if (!existing) {
        throw new NotFoundException("Invitation not found");
    }

    throw new ConflictException(
        "Invitation is expired, revoked, or already consumed"
    );
};
