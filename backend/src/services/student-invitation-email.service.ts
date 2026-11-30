import { Resend } from "resend";
import { emailSchema } from "../validators/auth.validation";

export interface StudentInvitationOtpEmail {
    recipient: string;
    code: string;
    expiresAt: Date;
}

export interface StudentInvitationEmail {
    recipient: string;
    studentName: string;
    workspaceName: string;
    registrationUrl: string;
    expiresAt: Date;
}

export interface StudentInvitationEmailProvider {
    readonly available: boolean;
    getConfigurationStatus?(): {
        apiKeyPresent: boolean;
        senderPresent: boolean;
        senderValid: boolean;
        senderDomain?: string;
    };
    sendOtpEmail(message: StudentInvitationOtpEmail): Promise<void>;
    sendInvitationEmail?(message: StudentInvitationEmail): Promise<void>;
}

export class StudentInvitationEmailConfigurationError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "StudentInvitationEmailConfigurationError";
    }
}

export class StudentInvitationEmailDeliveryError extends Error {
    constructor() {
        super("Student verification email delivery failed");
        this.name = "StudentInvitationEmailDeliveryError";
    }
}

interface ResendEmailPayload {
    from: string;
    to: string[];
    subject: string;
    html: string;
    text: string;
}

const buildStudentInvitationEmail = (
    message: StudentInvitationEmail,
    fromEmail: string
): ResendEmailPayload => {
    const studentName = escapeHtml(message.studentName);
    const workspaceName = escapeHtml(message.workspaceName);
    const registrationUrl = escapeHtml(message.registrationUrl);
    const expiresAt = escapeHtml(
        message.expiresAt.toISOString().slice(0, 10)
    );

    return {
        from: `Darsly <${fromEmail}>`,
        to: [message.recipient],
        subject: "دعوة الانضمام إلى Darsly",
        html: [
            '<div style="font-family:Arial,sans-serif;color:#17211b;line-height:1.8;direction:rtl;text-align:right">',
            `<p>مرحبًا ${studentName}،</p>`,
            `<p>دعتك مساحة عمل <strong>${workspaceName}</strong> للانضمام إلى منصة Darsly وإكمال تسجيل حساب الطالب.</p>`,
            `<p><a href="${registrationUrl}" style="display:inline-block;background:#087b59;color:#fff;padding:12px 18px;border-radius:10px;text-decoration:none">إكمال الدعوة والتسجيل</a></p>`,
            `<p>الرابط صالح حتى ${expiresAt}. بعد فتح الرابط، أدخل رمز الدعوة وأكمل التحقق من البريد الإلكتروني بخطوات واضحة.</p>`,
            "<p>إذا لم تطلب هذا الانضمام، يمكنك تجاهل الرسالة.</p>",
            "</div>",
        ].join(""),
        text: [
            `مرحبًا ${message.studentName}،`,
            `دعتك مساحة عمل ${message.workspaceName} للانضمام إلى منصة Darsly.`,
            `رابط التسجيل: ${message.registrationUrl}`,
            `الرابط صالح حتى ${expiresAt}.`,
            "أكمل التحقق من البريد الإلكتروني بخطوات واضحة.",
            "إذا لم تطلب هذا الانضمام، يمكنك تجاهل الرسالة.",
        ].join("\n"),
    };
};

interface ResendEmailResult {
    id?: string;
    error?: unknown;
}

export type ResendEmailSender = (
    apiKey: string,
    payload: ResendEmailPayload,
    signal: AbortSignal
) => Promise<ResendEmailResult>;

interface ResendEnvironment {
    RESEND_API_KEY?: string;
    RESEND_FROM_EMAIL?: string;
}

const getErrorProperty = (
    error: unknown,
    property: string
): string | number | undefined => {
    if (typeof error !== "object" || error === null || !(property in error)) {
        return undefined;
    }

    const value = (error as Record<string, unknown>)[property];
    return typeof value === "string" || typeof value === "number"
        ? value
        : undefined;
};

const getSafeErrorMessage = (
    error: unknown,
    sensitiveValues: string[]
): string | undefined => {
    const message =
        error instanceof Error
            ? error.message
            : getErrorProperty(error, "message");
    if (typeof message !== "string") {
        return undefined;
    }

    let safeMessage = message;
    for (const sensitiveValue of sensitiveValues) {
        if (sensitiveValue) {
            safeMessage = safeMessage
                .split(sensitiveValue)
                .join("[redacted]");
        }
    }

    return safeMessage
        .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, "[redacted-email]")
        .replace(/\b\d{6}\b/g, "[redacted-code]")
        .replace(/\b[a-f0-9]{64}\b/gi, "[redacted-token]")
        .replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]+\b/g, "[redacted-token]")
        .replace(/\bBearer\s+\S+/gi, "Bearer [redacted]")
        .slice(0, 500);
};

const logResendFailure = (
    stage: "otp" | "invitation",
    error: unknown,
    sensitiveValues: string[]
): void => {
    const errorName =
        getErrorProperty(error, "name") ??
        (error instanceof Error ? error.name : "ResendError");
    const errorCode =
        getErrorProperty(error, "code") ??
        getErrorProperty(error, "errorCode");
    const errorStatus =
        getErrorProperty(error, "statusCode") ??
        getErrorProperty(error, "status");
    const errorMessage = getSafeErrorMessage(error, sensitiveValues);

    console.error("Resend email delivery failed", {
        stage,
        errorName,
        ...(errorCode !== undefined ? { errorCode } : {}),
        ...(errorStatus !== undefined ? { errorStatus } : {}),
        ...(errorMessage ? { errorMessage } : {}),
    });
};

const RESEND_REQUEST_TIMEOUT_MS = 10_000;

const getResendConfiguration = (
    environment: ResendEnvironment
): { apiKey: string; fromEmail: string } => {
    const apiKey = environment.RESEND_API_KEY?.trim();
    if (!apiKey) {
        throw new StudentInvitationEmailConfigurationError(
            "RESEND_API_KEY is required for student verification email"
        );
    }

    const senderValue = environment.RESEND_FROM_EMAIL?.trim();
    if (!senderValue) {
        throw new StudentInvitationEmailConfigurationError(
            "RESEND_FROM_EMAIL is required for student verification email"
        );
    }

    const sender = emailSchema.safeParse(senderValue);
    if (!sender.success) {
        throw new StudentInvitationEmailConfigurationError(
            "RESEND_FROM_EMAIL must be a valid sender email address"
        );
    }

    return {
        apiKey,
        fromEmail: sender.data,
    };
};

const escapeHtml = (value: string): string =>
    value.replace(/[&<>"']/g, (character) => {
        switch (character) {
            case "&":
                return "&amp;";
            case "<":
                return "&lt;";
            case ">":
                return "&gt;";
            case '"':
                return "&quot;";
            default:
                return "&#39;";
        }
    });

export const buildStudentInvitationOtpEmail = (
    message: StudentInvitationOtpEmail,
    fromEmail: string
): ResendEmailPayload => {
    const code = escapeHtml(message.code);

    return {
        from: `Darsly <${fromEmail}>`,
        to: [message.recipient],
        subject: "Your Darsly verification code",
        html: [
            '<div style="font-family:Arial,sans-serif;color:#17211b;line-height:1.6">',
            "<p>You requested access to your student account in Darsly.</p>",
            `<p style="font-size:32px;font-weight:700;letter-spacing:8px;direction:ltr">${code}</p>`,
            "<p>This code expires in five minutes. Do not share it with anyone.</p>",
            "<p>If you did not request this code, you can ignore this email.</p>",
            "</div>",
        ].join(""),
        text: [
            "You requested access to your student account in Darsly.",
            "",
            `Your verification code is: ${message.code}`,
            "",
            "This code expires in five minutes. Do not share it with anyone.",
            "If you did not request this code, you can ignore this email.",
        ].join("\n"),
    };
};

const sendWithResend: ResendEmailSender = async (
    apiKey,
    payload,
    signal
) => {
    const resend = new Resend(apiKey);
    const { data, error } = await resend.emails.send(payload, { signal });
    return {
        id: data?.id,
        error,
    };
};

export class ResendStudentInvitationEmailProvider
    implements StudentInvitationEmailProvider
{
    constructor(
        private readonly sendEmail: ResendEmailSender = sendWithResend,
        private readonly getEnvironment: () => ResendEnvironment = () =>
            process.env
    ) {}

    get available(): boolean {
        try {
            getResendConfiguration(this.getEnvironment());
            return true;
        } catch {
            return false;
        }
    }

    getConfigurationStatus(): {
        apiKeyPresent: boolean;
        senderPresent: boolean;
        senderValid: boolean;
        senderDomain?: string;
    } {
        const environment = this.getEnvironment();
        const apiKeyPresent = Boolean(environment.RESEND_API_KEY?.trim());
        const senderValue = environment.RESEND_FROM_EMAIL?.trim();
        const senderPresent = Boolean(senderValue);
        const sender = senderValue
            ? emailSchema.safeParse(senderValue)
            : undefined;

        return {
            apiKeyPresent,
            senderPresent,
            senderValid: sender?.success ?? false,
            ...(sender?.success
                ? { senderDomain: sender.data.split("@")[1] }
                : {}),
        };
    }

    async sendOtpEmail(message: StudentInvitationOtpEmail): Promise<void> {
        const { apiKey, fromEmail } = getResendConfiguration(
            this.getEnvironment()
        );
        const payload = buildStudentInvitationOtpEmail(message, fromEmail);

        try {
            const result = await this.sendEmail(
                apiKey,
                payload,
                AbortSignal.timeout(RESEND_REQUEST_TIMEOUT_MS)
            );
            if (result.error || !result.id) {
                logResendFailure(
                    "otp",
                    result.error ?? new Error("Resend response did not include a message ID"),
                    [apiKey, fromEmail, message.recipient, message.code]
                );
                throw new StudentInvitationEmailDeliveryError();
            }
        } catch (error) {
            if (!(error instanceof StudentInvitationEmailDeliveryError)) {
                logResendFailure("otp", error, [
                    apiKey,
                    fromEmail,
                    message.recipient,
                    message.code,
                ]);
            }
            throw new StudentInvitationEmailDeliveryError();
        }
    }

    async sendInvitationEmail(message: StudentInvitationEmail): Promise<void> {
        const { apiKey, fromEmail } = getResendConfiguration(
            this.getEnvironment()
        );
        const payload = buildStudentInvitationEmail(message, fromEmail);

        try {
            const result = await this.sendEmail(
                apiKey,
                payload,
                AbortSignal.timeout(RESEND_REQUEST_TIMEOUT_MS)
            );
            if (result.error || !result.id) {
                logResendFailure(
                    "invitation",
                    result.error ?? new Error("Resend response did not include a message ID"),
                    [
                        apiKey,
                        fromEmail,
                        message.recipient,
                        message.studentName,
                        message.workspaceName,
                        message.registrationUrl,
                    ]
                );
                throw new StudentInvitationEmailDeliveryError();
            }
        } catch (error) {
            if (!(error instanceof StudentInvitationEmailDeliveryError)) {
                logResendFailure("invitation", error, [
                    apiKey,
                    fromEmail,
                    message.recipient,
                    message.studentName,
                    message.workspaceName,
                    message.registrationUrl,
                ]);
            }
            throw new StudentInvitationEmailDeliveryError();
        }
    }
}

export const resendStudentInvitationEmailProvider: StudentInvitationEmailProvider =
    new ResendStudentInvitationEmailProvider();
