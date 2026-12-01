import assert from "node:assert/strict";
import { TestContext, test } from "node:test";
import { SendMailOptions } from "nodemailer";
import { Types } from "mongoose";
import {
    createRequestStudentInvitationOtpController,
} from "../src/controllers/student-invitation-redemption.controller";
import StudentInvitationModel from "../src/models/student-invitation.model";
import StudentInvitationRedemptionModel from "../src/models/student-invitation-redemption.model";
import StudentModel from "../src/models/student.model";
import WorkspaceModel from "../src/models/workspace.model";
import {
    SmtpStudentInvitationEmailProvider,
    SmtpTransportFactory,
    StudentEmailConfigurationError,
    StudentEmailDeliveryError,
    StudentInvitationEmail,
    StudentInvitationOtpEmail,
} from "../src/services/student-invitation-email.service";
import {
    sendStudentInvitationEmailService,
} from "../src/services/student-invitation.service";
import {
    requestStudentInvitationOtpService,
} from "../src/services/student-invitation-redemption.service";
import {
    createStudentInvitationClaimTokenHash,
    createStudentInvitationOtpHash,
    createStudentInvitationSecretHash,
} from "../src/services/student-invitation-otp.crypto";
import {
    ServiceUnavailableException,
} from "../src/utils/app-error";

const workspaceId = new Types.ObjectId();
const studentId = new Types.ObjectId();
const invitationId = new Types.ObjectId();
const redemptionId = new Types.ObjectId();
const claimToken = "c".repeat(64);
const invitationSecret = "d".repeat(64);
const now = new Date("2026-04-04T10:00:00.000Z");
const otpSecret = "phase8-test-jwt-secret-with-32-bytes-minimum";
const smtpPassword = "smtp-password-that-must-not-be-logged";
const smtpUser = "smtp-user@example.test";
const studentEmail = "student@example.test";
const smtpEnvironment = {
    SMTP_HOST: "smtp.example.test",
    SMTP_PORT: "587",
    SMTP_SECURE: "false",
    SMTP_USER: smtpUser,
    SMTP_PASS: smtpPassword,
    SMTP_FROM_EMAIL: "no-reply@example.test",
    SMTP_FROM_NAME: "Darsly",
};

const message: StudentInvitationOtpEmail = {
    recipient: studentEmail,
    code: "031729",
    expiresAt: new Date(now.getTime() + 5 * 60 * 1000),
};
const invitationMessage: StudentInvitationEmail = {
    recipient: studentEmail,
    studentName: "Student Name",
    workspaceName: "Example Workspace",
    registrationUrl: `https://darsly-alpha.vercel.app/sign-up/student?secret=${invitationSecret}`,
    expiresAt: new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000),
};

let rateReservationId = 0;
const testRateLimiter = {
    reserve: async (keyHash: string) => ({
        keyHash,
        reservationId: `smtp-test-reservation-${++rateReservationId}`,
    }),
    release: async () => undefined,
};

const makeQuery = <T>(value: T) => {
    const query = {
        select: () => query,
        then: (
            resolve: (result: T) => unknown,
            reject: (error: unknown) => unknown
        ) => Promise.resolve(value).then(resolve, reject),
    };
    return query;
};

const makeRedemption = () => ({
    _id: redemptionId,
    invitationId,
    workspaceId,
    studentId,
    claimTokenHash: createStudentInvitationClaimTokenHash(claimToken),
    state: "claimed",
    otpStatus: "none",
    otpChallengeVersion: 0,
});

const makeProvider = (
    sendMail: (options: SendMailOptions) => Promise<unknown>,
    environment: Record<string, string | undefined> = smtpEnvironment
) => {
    let transportCount = 0;
    const factory: SmtpTransportFactory = () => {
        transportCount += 1;
        return { sendMail };
    };
    const provider = new SmtpStudentInvitationEmailProvider(
        factory,
        () => environment
    );
    return {
        provider,
        get transportCount() {
            return transportCount;
        },
    };
};

const withOtpSecret = async <T>(callback: () => Promise<T>): Promise<T> => {
    const previous = process.env.JWT_SECRET;
    process.env.JWT_SECRET = otpSecret;
    try {
        return await callback();
    } finally {
        if (previous === undefined) {
            delete process.env.JWT_SECRET;
        } else {
            process.env.JWT_SECRET = previous;
        }
    }
};

test("SMTP configuration rejects each missing required value", async () => {
    const requiredVariables = [
        "SMTP_HOST",
        "SMTP_PORT",
        "SMTP_SECURE",
        "SMTP_USER",
        "SMTP_PASS",
        "SMTP_FROM_EMAIL",
    ] as const;

    for (const variable of requiredVariables) {
        const environment = { ...smtpEnvironment, [variable]: " " };
        const provider = makeProvider(async () => ({}), environment).provider;
        assert.equal(provider.available, false);
        await assert.rejects(
            provider.sendOtpEmail(message),
            (error: unknown) =>
                error instanceof StudentEmailConfigurationError &&
                error.message.includes(variable)
        );
    }
});

test("SMTP port and secure options are parsed strictly", () => {
    for (const port of ["", "0", "65536", "25.5", "abc"]) {
        const provider = makeProvider(async () => ({}), {
            ...smtpEnvironment,
            SMTP_PORT: port,
        }).provider;
        assert.equal(provider.available, false);
    }
    for (const secure of ["", "1", "yes", "on"]) {
        const provider = makeProvider(async () => ({}), {
            ...smtpEnvironment,
            SMTP_SECURE: secure,
        }).provider;
        assert.equal(provider.available, false);
    }

    let capturedOptions: Parameters<SmtpTransportFactory>[0] | undefined;
    const provider = new SmtpStudentInvitationEmailProvider(
        (options) => {
            capturedOptions = options;
            return {
                sendMail: async () => ({
                    messageId: "smtp-message-id",
                    accepted: [studentEmail],
                    rejected: [],
                }),
            };
        },
        () => ({
            ...smtpEnvironment,
            SMTP_PORT: "465",
            SMTP_SECURE: "true",
        })
    );

    return provider.sendOtpEmail(message).then(() => {
        assert.equal(capturedOptions?.port, 465);
        assert.equal(capturedOptions?.secure, true);
    });
});

test("SMTP configuration rejects invalid sender and sender name", async () => {
    const invalidSender = makeProvider(async () => ({}), {
        ...smtpEnvironment,
        SMTP_FROM_EMAIL: "not-an-email",
    }).provider;
    assert.equal(invalidSender.available, false);

    const invalidName = makeProvider(async () => ({}), {
        ...smtpEnvironment,
        SMTP_FROM_NAME: "Darsly\r\nBcc: other@example.test",
    }).provider;
    assert.equal(invalidName.available, false);
    await assert.rejects(
        invalidName.sendOtpEmail(message),
        (error: unknown) =>
            error instanceof StudentEmailConfigurationError &&
            error.message.includes("SMTP_FROM_NAME")
    );
});

test("SMTP provider sends invitation and OTP email through one cached transport", async (t: TestContext) => {
    const infoLog = t.mock.method(console, "info", () => undefined);
    const sentMessages: SendMailOptions[] = [];
    const smtp = makeProvider(async (options) => {
        sentMessages.push(options);
        return {
            messageId: "smtp-message-id",
            accepted: [studentEmail],
            rejected: [],
        };
    });
    const { provider } = smtp;

    assert.equal(provider.available, true);
    await provider.sendOtpEmail(message, "otp-request");
    await provider.sendInvitationEmail(invitationMessage, "invitation-request");

    assert.equal(smtp.transportCount, 1);
    assert.equal(sentMessages.length, 2);
    assert.deepEqual(sentMessages[0].from, {
        name: "Darsly",
        address: "no-reply@example.test",
    });
    assert.equal(sentMessages[0].to, studentEmail);
    assert.match(String(sentMessages[0].subject), /verification code/i);
    assert.match(String(sentMessages[0].text), /031729/);
    assert.match(String(sentMessages[0].text), /expires in five minutes/i);
    assert.equal(sentMessages[1].to, studentEmail);
    assert.match(String(sentMessages[1].subject), /دعوة الانضمام/);
    assert.match(String(sentMessages[1].html), /Student Name/);
    assert.match(String(sentMessages[1].html), /Example Workspace/);
    assert.match(String(sentMessages[1].text), new RegExp(invitationSecret));
    const diagnostics = JSON.stringify(infoLog.mock.calls);
    assert.match(diagnostics, /"operation":"otp"/);
    assert.match(diagnostics, /"operation":"invitation"/);
    assert.match(diagnostics, /"stage":"provider_started"/);
    assert.match(diagnostics, /"stage":"provider_succeeded"/);
    assert.match(diagnostics, /"requestId":"otp-request"/);
    assert.match(diagnostics, /"requestId":"invitation-request"/);
    assert.doesNotMatch(diagnostics, new RegExp(studentEmail));
    assert.doesNotMatch(diagnostics, new RegExp(message.code));
    assert.doesNotMatch(diagnostics, new RegExp(invitationSecret));
});

test("SMTP provider treats a rejected recipient as delivery failure", async (t: TestContext) => {
    const errorLog = t.mock.method(console, "error", () => undefined);
    const { provider } = makeProvider(async () => ({
        accepted: [],
        rejected: [studentEmail],
    }));

    await assert.rejects(
        provider.sendOtpEmail(message),
        StudentEmailDeliveryError
    );

    const diagnostics = JSON.stringify(errorLog.mock.calls);
    assert.match(diagnostics, /EENVELOPE/);
    assert.doesNotMatch(diagnostics, new RegExp(studentEmail));
});

test("SMTP errors log safe diagnostics and expose only a generic delivery error", async (t: TestContext) => {
    const errorLog = t.mock.method(console, "error", () => undefined);
    const infoLog = t.mock.method(console, "info", () => undefined);
    const smtpError = Object.assign(
        new Error(`Invalid login for ${smtpUser}, pass ${smtpPassword}, recipient ${studentEmail}, code ${message.code}`),
        {
            code: "EAUTH",
            responseCode: 535,
            response: `535 Authentication failed for ${smtpUser} ${smtpPassword}`,
            command: [
                "AUTH PLAIN",
                Buffer.from(`${smtpUser}:${smtpPassword}`).toString("base64"),
            ].join(" "),
        }
    );
    const { provider } = makeProvider(async () => {
        throw smtpError;
    });

    await assert.rejects(
        provider.sendOtpEmail(message, "request-123"),
        StudentEmailDeliveryError
    );

    const diagnostics = JSON.stringify(errorLog.mock.calls);
    assert.match(diagnostics, /"provider":"SMTP"/);
    assert.match(diagnostics, /"operation":"otp"/);
    assert.match(diagnostics, /"requestId":"request-123"/);
    assert.match(diagnostics, /"errorName":"Error"/);
    assert.match(diagnostics, /EAUTH/);
    assert.match(diagnostics, /"failureType":"smtp_authentication_failure"/);
    assert.match(diagnostics, /"errorCommand":"AUTH"/);
    assert.match(diagnostics, /"errorResponseCode":535/);
    assert.match(diagnostics, /535/);
    assert.doesNotMatch(diagnostics, new RegExp(smtpPassword));
    assert.doesNotMatch(
        diagnostics,
        new RegExp(Buffer.from(`${smtpUser}:${smtpPassword}`).toString("base64"))
    );
    assert.doesNotMatch(diagnostics, new RegExp(smtpUser));
    assert.doesNotMatch(diagnostics, new RegExp(studentEmail));
    assert.doesNotMatch(diagnostics, new RegExp(message.code));
    assert.doesNotMatch(diagnostics, /AUTH PLAIN/);
    const startDiagnostics = JSON.stringify(infoLog.mock.calls);
    assert.match(startDiagnostics, /"operation":"otp"/);
    assert.match(startDiagnostics, /"stage":"provider_started"/);
    assert.match(startDiagnostics, /"requestId":"request-123"/);
    assert.doesNotMatch(startDiagnostics, new RegExp(studentEmail));
    assert.doesNotMatch(startDiagnostics, new RegExp(message.code));
});

test("SMTP invitation failure redacts invitation URL and does not change invitation state", async (t: TestContext) => {
    const errorLog = t.mock.method(console, "error", () => undefined);
    const query = makeQuery({
        _id: invitationId,
        workspaceId,
        studentId,
        secretHash: createStudentInvitationSecretHash(invitationSecret),
        expiresAt: invitationMessage.expiresAt,
    });
    const invitationLookup = t.mock.method(
        StudentInvitationModel,
        "findOne",
        (() => query) as never
    );
    const invitationMutation = t.mock.method(
        StudentInvitationModel,
        "findOneAndUpdate",
        (async () => {
            throw new Error("Invitation state must not change after delivery failure");
        }) as never
    );
    t.mock.method(
        StudentModel,
        "findOne",
        (async () => ({
            _id: studentId,
            email: studentEmail,
            name: invitationMessage.studentName,
            workspaceId,
            status: "active",
        })) as never
    );
    t.mock.method(
        WorkspaceModel,
        "findOne",
        (async () => ({ _id: workspaceId, name: invitationMessage.workspaceName })) as never
    );
    const { provider } = makeProvider(async () => {
        throw Object.assign(
            new Error(`Failed sending ${invitationMessage.registrationUrl} to ${studentEmail}`),
            { code: "ECONNECTION", responseCode: 421 }
        );
    });

    await assert.rejects(
        sendStudentInvitationEmailService(
            workspaceId,
            invitationId.toString(),
            invitationSecret,
            "https://darsly-alpha.vercel.app",
            provider,
            "invitation-request"
        ),
        StudentEmailDeliveryError
    );

    assert.equal(invitationLookup.mock.callCount(), 1);
    assert.equal(invitationMutation.mock.callCount(), 0);
    const diagnostics = JSON.stringify(errorLog.mock.calls);
    assert.match(diagnostics, /"operation":"invitation"/);
    assert.match(diagnostics, /"requestId":"invitation-request"/);
    assert.match(diagnostics, /ECONNECTION/);
    assert.match(diagnostics, /"failureType":"smtp_connection_failure"/);
    assert.match(diagnostics, /421/);
    assert.doesNotMatch(diagnostics, new RegExp(invitationSecret));
    assert.doesNotMatch(diagnostics, new RegExp(studentEmail));
    assert.doesNotMatch(diagnostics, new RegExp(invitationMessage.studentName));
    assert.doesNotMatch(diagnostics, new RegExp(invitationMessage.workspaceName));
});

test("missing SMTP configuration is logged safely and prevents provider creation", async (t: TestContext) => {
    const errorLog = t.mock.method(console, "error", () => undefined);
    const infoLog = t.mock.method(console, "info", () => undefined);
    let transportCreations = 0;
    const provider = new SmtpStudentInvitationEmailProvider(
        () => {
            transportCreations += 1;
            return { sendMail: async () => ({}) };
        },
        () => ({})
    );

    await assert.rejects(
        requestStudentInvitationOtpService(
            redemptionId.toString(),
            claimToken,
            "192.0.2.10",
            provider,
            now,
            testRateLimiter,
            "missing-config-request"
        ),
        ServiceUnavailableException
    );

    assert.equal(transportCreations, 0);
    const diagnostics = JSON.stringify(errorLog.mock.calls);
    assert.match(diagnostics, /SMTP email configuration unavailable/);
    assert.match(diagnostics, /"stage":"configuration_missing_or_invalid"/);
    assert.match(diagnostics, /"operation":"otp"/);
    assert.match(diagnostics, /"requestId":"missing-config-request"/);
    assert.match(diagnostics, /"hostPresent":false/);
    assert.doesNotMatch(diagnostics, new RegExp(claimToken));
    const startDiagnostics = JSON.stringify(infoLog.mock.calls);
    assert.match(startDiagnostics, /"stage":"service_started"/);
    assert.match(startDiagnostics, /"requestId":"missing-config-request"/);
});

test("OTP errors before the SMTP provider are diagnosed without exposing request secrets", async (t: TestContext) => {
    const errorLog = t.mock.method(console, "error", () => undefined);
    let sendMailCalls = 0;
    const databaseError = Object.assign(
        new Error(`Database error for ${claimToken} and ${studentEmail}`),
        { name: "MongoServerError" }
    );
    const rejectedQuery = {
        select: () => rejectedQuery,
        then: (
            resolve: (value: unknown) => unknown,
            reject: (error: unknown) => unknown
        ) => Promise.reject(databaseError).then(resolve, reject),
    };
    t.mock.method(
        StudentInvitationRedemptionModel,
        "findOne",
        (() => rejectedQuery) as never
    );
    const { provider } = makeProvider(async () => {
        sendMailCalls += 1;
        return { accepted: [studentEmail], rejected: [] };
    });

    await assert.rejects(
        requestStudentInvitationOtpService(
            redemptionId.toString(),
            claimToken,
            "192.0.2.10",
            provider,
            now,
            testRateLimiter,
            "before-provider-request"
        ),
        databaseError
    );

    assert.equal(sendMailCalls, 0);
    const diagnostics = JSON.stringify(errorLog.mock.calls);
    assert.match(diagnostics, /before SMTP provider/);
    assert.match(diagnostics, /"stage":"before_smtp_provider"/);
    assert.match(diagnostics, /"operation":"otp"/);
    assert.match(diagnostics, /"requestId":"before-provider-request"/);
    assert.match(diagnostics, /"errorName":"MongoServerError"/);
    assert.doesNotMatch(diagnostics, new RegExp(claimToken));
    assert.doesNotMatch(diagnostics, new RegExp(studentEmail));
});

test("OTP challenge is cleared and marked failed when SMTP delivery fails", async (t: TestContext) => {
    await withOtpSecret(async () => {
        const redemption = makeRedemption();
        const reserved = {
            ...redemption,
            state: "otp_pending",
            otpStatus: "sending",
            otpChallengeVersion: 1,
        };
        const updates: Array<Record<string, unknown>> = [];
        let updateCount = 0;
        t.mock.method(
            StudentInvitationRedemptionModel,
            "findOne",
            (() => makeQuery(redemption)) as never
        );
        t.mock.method(
            StudentInvitationRedemptionModel,
            "findOneAndUpdate",
            ((filter: Record<string, unknown>, update: Record<string, unknown>) => {
                updates.push({ filter, update });
                updateCount += 1;
                return updateCount === 1
                    ? makeQuery(reserved)
                    : Promise.resolve(null);
            }) as never
        );
        t.mock.method(
            StudentInvitationModel,
            "findOne",
            (async () => ({ _id: invitationId })) as never
        );
        t.mock.method(
            StudentModel,
            "findOne",
            (async () => ({
                _id: studentId,
                workspaceId,
                email: studentEmail,
                status: "active",
            })) as never
        );
        t.mock.method(
            WorkspaceModel,
            "findOne",
            (async () => ({ _id: workspaceId, status: "active" })) as never
        );
        const errorLog = t.mock.method(console, "error", () => undefined);
        const infoLog = t.mock.method(console, "info", () => undefined);
        const { provider } = makeProvider(async () => {
            throw Object.assign(new Error("SMTP connection timed out"), {
                code: "ETIMEDOUT",
            });
        });

        await assert.rejects(
            requestStudentInvitationOtpService(
                redemptionId.toString(),
                claimToken,
                "192.0.2.10",
                provider,
                now,
                testRateLimiter,
                "otp-request"
            ),
            ServiceUnavailableException
        );

        assert.equal(updateCount, 2);
        const reservationSet = (
            updates[0].update as Record<string, unknown>
        ).$set as Record<string, unknown>;
        const cleanup = (
            updates[1].update as Record<string, unknown>
        ).$set as Record<string, unknown>;
        assert.equal(reservationSet.otpStatus, "sending");
        assert.equal(cleanup.otpStatus, "failed");
        assert.equal(cleanup.otpHash, null);
        assert.equal(cleanup.otpEmailHash, null);
        const diagnostics = JSON.stringify(errorLog.mock.calls);
        assert.match(diagnostics, /ETIMEDOUT/);
        assert.match(diagnostics, /"failureType":"smtp_connection_failure"/);
        assert.match(diagnostics, /"stage":"smtp_provider_failure"/);
        assert.match(diagnostics, /"requestId":"otp-request"/);
        assert.doesNotMatch(diagnostics, new RegExp(message.code));
        assert.doesNotMatch(diagnostics, new RegExp(studentEmail));
        assert.doesNotMatch(diagnostics, new RegExp(claimToken));
        const startDiagnostics = JSON.stringify(infoLog.mock.calls);
        assert.match(startDiagnostics, /"stage":"service_started"/);
        assert.match(startDiagnostics, /"stage":"provider_started"/);
        assert.doesNotMatch(startDiagnostics, new RegExp(message.code));
        assert.doesNotMatch(startDiagnostics, new RegExp(studentEmail));
    });
});

test("successful OTP delivery persists a hash and marks the challenge sent", async (t: TestContext) => {
    await withOtpSecret(async () => {
        const redemption = makeRedemption();
        const reserved = {
            ...redemption,
            state: "otp_pending",
            otpStatus: "sending",
            otpChallengeVersion: 1,
        };
        const updates: Array<Record<string, unknown>> = [];
        let updateCount = 0;
        let delivered: SendMailOptions | undefined;
        t.mock.method(
            StudentInvitationRedemptionModel,
            "findOne",
            (() => makeQuery(redemption)) as never
        );
        t.mock.method(
            StudentInvitationRedemptionModel,
            "findOneAndUpdate",
            ((filter: Record<string, unknown>, update: Record<string, unknown>) => {
                updates.push({ filter, update });
                updateCount += 1;
                return updateCount === 1
                    ? makeQuery(reserved)
                    : Promise.resolve({ ...reserved, otpStatus: "sent" });
            }) as never
        );
        t.mock.method(
            StudentInvitationModel,
            "findOne",
            (async () => ({ _id: invitationId })) as never
        );
        t.mock.method(
            StudentModel,
            "findOne",
            (async () => ({
                _id: studentId,
                workspaceId,
                email: studentEmail,
                status: "active",
            })) as never
        );
        t.mock.method(
            WorkspaceModel,
            "findOne",
            (async () => ({ _id: workspaceId, status: "active" })) as never
        );
        const { provider } = makeProvider(async (options) => {
            delivered = options;
            return {
                messageId: "smtp-message-id",
                accepted: [studentEmail],
                rejected: [],
            };
        });
        const infoLog = t.mock.method(console, "info", () => undefined);

        await requestStudentInvitationOtpService(
            redemptionId.toString(),
            claimToken,
            "192.0.2.10",
            provider,
            now,
            testRateLimiter,
            "otp-success-request"
        );

        assert.equal(updateCount, 2);
        const reservationSet = (
            updates[0].update as Record<string, unknown>
        ).$set as Record<string, unknown>;
        const deliveredSet = (
            updates[1].update as Record<string, unknown>
        ).$set as Record<string, unknown>;
        const code = String(delivered?.text).match(
            /Your verification code is: (\d{6})/
        )?.[1];
        assert.ok(code);
        assert.equal(
            reservationSet.otpHash,
            createStudentInvitationOtpHash(redemptionId.toString(), code)
        );
        assert.notEqual(reservationSet.otpHash, code);
        assert.equal(deliveredSet.otpStatus, "sent");
        const diagnostics = JSON.stringify(infoLog.mock.calls);
        assert.match(diagnostics, /"stage":"service_started"/);
        assert.match(diagnostics, /"stage":"provider_started"/);
        assert.match(diagnostics, /"stage":"provider_succeeded"/);
        assert.match(diagnostics, /"stage":"smtp_send_succeeded"/);
        assert.match(diagnostics, /"stage":"otp_request_succeeded"/);
        assert.match(diagnostics, /"requestId":"otp-success-request"/);
        assert.doesNotMatch(diagnostics, new RegExp(studentEmail));
        assert.doesNotMatch(diagnostics, new RegExp(code));
    });
});

test("OTP controller forwards request ID and does not expose code or claim token", async (t: TestContext) => {
    const infoLog = t.mock.method(console, "info", () => undefined);
    const controller = createRequestStudentInvitationOtpController(
        async () => undefined
    );
    const response = {
        statusCode: 0,
        body: undefined as unknown,
        status(code: number) {
            this.statusCode = code;
            return this;
        },
        json(body: unknown) {
            this.body = body;
        },
    };
    let nextError: unknown;

    await controller(
        {
            validated: {
                params: { redemptionId: redemptionId.toString() },
                body: { claimToken },
            },
            get: () => "vercel-request-id",
        } as never,
        response as never,
        (error?: unknown) => {
            nextError = error;
        }
    );

    assert.equal(nextError, undefined);
    assert.equal(response.statusCode, 202);
    assert.doesNotMatch(JSON.stringify(response.body), new RegExp(message.code));
    assert.doesNotMatch(JSON.stringify(response.body), new RegExp(claimToken));
    const diagnostics = JSON.stringify(infoLog.mock.calls);
    assert.match(diagnostics, /"operation":"otp"/);
    assert.match(diagnostics, /"stage":"controller_started"/);
    assert.match(diagnostics, /"requestId":"vercel-request-id"/);
    assert.doesNotMatch(diagnostics, new RegExp(claimToken));
});
