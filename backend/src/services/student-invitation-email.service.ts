import nodemailer, { SendMailOptions } from "nodemailer";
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

export type StudentEmailOperation = "otp" | "invitation";

export interface StudentInvitationEmailProvider {
    readonly available: boolean;
    getConfigurationStatus?(): SmtpConfigurationStatus;
    sendOtpEmail(
        message: StudentInvitationOtpEmail,
        requestId?: string
    ): Promise<void>;
    sendInvitationEmail?(
        message: StudentInvitationEmail,
        requestId?: string
    ): Promise<void>;
}

export class StudentEmailConfigurationError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "StudentEmailConfigurationError";
    }
}

export class StudentEmailDeliveryError extends Error {
    constructor() {
        super("Student email delivery failed");
        this.name = "StudentEmailDeliveryError";
    }
}

interface SmtpEnvironment {
    SMTP_HOST?: string;
    SMTP_PORT?: string;
    SMTP_SECURE?: string;
    SMTP_USER?: string;
    SMTP_PASS?: string;
    SMTP_FROM_EMAIL?: string;
    SMTP_FROM_NAME?: string;
}

export interface SmtpTransportOptions {
    host: string;
    port: number;
    secure: boolean;
    auth: {
        user: string;
        pass: string;
    };
    connectionTimeout: number;
    greetingTimeout: number;
    socketTimeout: number;
}

export interface SmtpTransport {
    sendMail(message: SendMailOptions): Promise<unknown>;
    close?(): void;
}

export type SmtpTransportFactory = (
    options: SmtpTransportOptions
) => SmtpTransport;

export interface SmtpConfigurationStatus {
    hostPresent: boolean;
    portValid: boolean;
    secureValid: boolean;
    userPresent: boolean;
    passwordPresent: boolean;
    senderPresent: boolean;
    senderValid: boolean;
    fromNameValid: boolean;
}

interface SmtpConfiguration {
    host: string;
    port: number;
    secure: boolean;
    user: string;
    password: string;
    fromEmail: string;
    fromName: string;
}

interface EmailContent {
    to: string;
    subject: string;
    html: string;
    text: string;
}

const EMAIL_TIMEOUT_MS = 10_000;

const readRequired = (
    environment: SmtpEnvironment,
    name: keyof SmtpEnvironment
): string => {
    const value = environment[name]?.trim();
    if (!value) {
        throw new StudentEmailConfigurationError(
            `${name} is required for SMTP email delivery`
        );
    }

    return value;
};

const parsePort = (value: string): number => {
    if (!/^\d+$/.test(value)) {
        throw new StudentEmailConfigurationError(
            "SMTP_PORT must be an integer between 1 and 65535"
        );
    }

    const port = Number(value);
    if (!Number.isSafeInteger(port) || port < 1 || port > 65535) {
        throw new StudentEmailConfigurationError(
            "SMTP_PORT must be an integer between 1 and 65535"
        );
    }

    return port;
};

const parseSecure = (value: string): boolean => {
    const normalized = value.trim().toLowerCase();
    if (normalized === "true") return true;
    if (normalized === "false") return false;

    throw new StudentEmailConfigurationError(
        "SMTP_SECURE must be either true or false"
    );
};

const getSmtpConfiguration = (
    environment: SmtpEnvironment
): SmtpConfiguration => {
    const host = readRequired(environment, "SMTP_HOST");
    const port = parsePort(readRequired(environment, "SMTP_PORT"));
    const secure = parseSecure(readRequired(environment, "SMTP_SECURE"));
    const user = readRequired(environment, "SMTP_USER");
    const password = readRequired(environment, "SMTP_PASS");
    const senderValue = readRequired(environment, "SMTP_FROM_EMAIL");
    const sender = emailSchema.safeParse(senderValue);
    if (!sender.success) {
        throw new StudentEmailConfigurationError(
            "SMTP_FROM_EMAIL must be a valid email address"
        );
    }

    const fromName = environment.SMTP_FROM_NAME?.trim() || "Darsly";
    if (/[\r\n]/.test(fromName) || fromName.length > 100) {
        throw new StudentEmailConfigurationError(
            "SMTP_FROM_NAME must be at most 100 characters and cannot contain line breaks"
        );
    }

    return {
        host,
        port,
        secure,
        user,
        password,
        fromEmail: sender.data,
        fromName,
    };
};

const getSmtpConfigurationStatus = (
    environment: SmtpEnvironment
): SmtpConfigurationStatus => {
    const port = environment.SMTP_PORT?.trim() ?? "";
    const secure = environment.SMTP_SECURE?.trim().toLowerCase();
    const sender = environment.SMTP_FROM_EMAIL?.trim();
    const fromName = environment.SMTP_FROM_NAME?.trim() || "Darsly";

    return {
        hostPresent: Boolean(environment.SMTP_HOST?.trim()),
        portValid:
            /^\d+$/.test(port) &&
            Number.isSafeInteger(Number(port)) &&
            Number(port) >= 1 &&
            Number(port) <= 65535,
        secureValid: secure === "true" || secure === "false",
        userPresent: Boolean(environment.SMTP_USER?.trim()),
        passwordPresent: Boolean(environment.SMTP_PASS?.trim()),
        senderPresent: Boolean(sender),
        senderValid: sender ? emailSchema.safeParse(sender).success : false,
        fromNameValid:
            !/[\r\n]/.test(fromName) && fromName.length <= 100,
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

export const buildStudentInvitationEmail = (
    message: StudentInvitationEmail
): Pick<EmailContent, "subject" | "html" | "text"> => {
    const studentName = escapeHtml(message.studentName);
    const workspaceName = escapeHtml(message.workspaceName);
    const registrationUrl = escapeHtml(message.registrationUrl);
    const expiresAt = escapeHtml(
        message.expiresAt.toISOString().slice(0, 10)
    );

    return {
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

export const buildStudentInvitationOtpEmail = (
    message: StudentInvitationOtpEmail
): Pick<EmailContent, "subject" | "html" | "text"> => {
    const code = escapeHtml(message.code);

    return {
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

const getProperty = (
    error: unknown,
    property: string
): unknown =>
    typeof error === "object" &&
    error !== null &&
    property in error
        ? (error as Record<string, unknown>)[property]
        : undefined;

const redactEmail = (value: string): string =>
    value.replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, "[redacted-email]");

const escapeRegExp = (value: string): string =>
    value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const getSafeErrorMessage = (
    error: unknown,
    sensitiveValues: string[]
): string | undefined => {
    const rawMessage =
        error instanceof Error
            ? error.message
            : getProperty(error, "message");
    if (typeof rawMessage !== "string") return undefined;

    let message = rawMessage;
    for (const secret of sensitiveValues) {
        if (secret) {
            message = message.replace(
                new RegExp(escapeRegExp(secret), "gi"),
                "[redacted]"
            );
        }
    }

    return redactEmail(message)
        .replace(/https?:\/\/[^\s"'<>]+/gi, "[redacted-url]")
        .replace(/\b\d{6}\b/g, "[redacted-code]")
        .replace(/\b[a-f0-9]{64}\b/gi, "[redacted-token]")
        .replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]+\b/g, "[redacted-token]")
        .replace(/\bBearer\s+\S+/gi, "Bearer [redacted]")
        .slice(0, 500);
};

const asSafeLabel = (
    value: unknown,
    sensitiveValues: string[]
): string | number | undefined => {
    if (typeof value === "number") return value;
    if (typeof value !== "string") return undefined;
    return getSafeErrorMessage({ message: value }, sensitiveValues);
};

const logSmtpFailure = (
    operation: StudentEmailOperation,
    error: unknown,
    sensitiveValues: string[],
    requestId?: string
): void => {
    const rawCode = getProperty(error, "code");
    const errorName = asSafeLabel(
        error instanceof Error ? error.name : getProperty(error, "name"),
        sensitiveValues
    );
    const code = asSafeLabel(rawCode, sensitiveValues);
    const failureType =
        rawCode === "EAUTH"
            ? "smtp_authentication_failure"
            : typeof rawCode === "string" &&
                [
                    "ECONNECTION",
                    "ETIMEDOUT",
                    "ESOCKET",
                    "EDNS",
                    "ETLS",
                    "ECONNREFUSED",
                    "ECONNRESET",
                    "EHOSTUNREACH",
                    "ENOTFOUND",
                ].includes(rawCode)
              ? "smtp_connection_failure"
              : "smtp_send_failure";
    const responseCode = asSafeLabel(
        getProperty(error, "responseCode"),
        sensitiveValues
    );
    const rawCommand = getProperty(error, "command");
    const commandMatch =
        typeof rawCommand === "string"
            ? rawCommand.trim().match(/^[A-Za-z]+/)
            : undefined;
    const errorMessage = getSafeErrorMessage(error, sensitiveValues);
    const smtpResponse = getSafeErrorMessage(
        { message: getProperty(error, "response") },
        sensitiveValues
    );

    console.error("SMTP email delivery failed", {
        provider: "SMTP",
        operation,
        stage: "send",
        failureType,
        ...(requestId ? { requestId } : {}),
        ...(errorName ? { errorName } : {}),
        ...(code !== undefined ? { errorCode: code } : {}),
        ...(commandMatch ? { errorCommand: commandMatch[0].toUpperCase() } : {}),
        ...(responseCode !== undefined ? { errorResponseCode: responseCode } : {}),
        ...(errorMessage ? { errorMessage } : {}),
        ...(smtpResponse ? { smtpResponse } : {}),
    });
};

export const logSmtpConfigurationFailure = (
    provider: StudentInvitationEmailProvider,
    operation: StudentEmailOperation,
    requestId?: string,
    error?: unknown
): void => {
    let status: SmtpConfigurationStatus | undefined;
    try {
        status = provider.getConfigurationStatus?.();
    } catch {
        status = undefined;
    }

    const invalidVariables = status
        ? Object.entries({
              SMTP_HOST: status.hostPresent,
              SMTP_PORT: status.portValid,
              SMTP_SECURE: status.secureValid,
              SMTP_USER: status.userPresent,
              SMTP_PASS: status.passwordPresent,
              SMTP_FROM_EMAIL: status.senderPresent && status.senderValid,
              SMTP_FROM_NAME: status.fromNameValid,
          })
              .filter(([, valid]) => !valid)
              .map(([name]) => name)
        : undefined;

    console.error("SMTP email configuration unavailable", {
        provider: "SMTP",
        operation,
        stage: "configuration_missing_or_invalid",
        ...(requestId ? { requestId } : {}),
        ...(status ? { configuration: status } : { diagnosticAvailable: false }),
        ...(invalidVariables?.length ? { invalidVariables } : {}),
        ...(error instanceof Error ? { errorName: error.name } : {}),
    });
};

const createSmtpTransport: SmtpTransportFactory = (options) =>
    nodemailer.createTransport(options);

export class SmtpStudentInvitationEmailProvider
    implements StudentInvitationEmailProvider
{
    private cachedConfigurationKey: string | undefined;
    private cachedTransport: SmtpTransport | undefined;

    constructor(
        private readonly createTransport: SmtpTransportFactory =
            createSmtpTransport,
        private readonly getEnvironment: () => SmtpEnvironment = () =>
            process.env
    ) {}

    get available(): boolean {
        try {
            getSmtpConfiguration(this.getEnvironment());
            return true;
        } catch {
            return false;
        }
    }

    getConfigurationStatus(): SmtpConfigurationStatus {
        return getSmtpConfigurationStatus(this.getEnvironment());
    }

    private getTransport(
        configuration: SmtpConfiguration
    ): SmtpTransport {
        const key = JSON.stringify(configuration);
        if (this.cachedTransport && this.cachedConfigurationKey === key) {
            return this.cachedTransport;
        }

        this.cachedTransport?.close?.();
        this.cachedTransport = this.createTransport({
            host: configuration.host,
            port: configuration.port,
            secure: configuration.secure,
            auth: {
                user: configuration.user,
                pass: configuration.password,
            },
            connectionTimeout: EMAIL_TIMEOUT_MS,
            greetingTimeout: EMAIL_TIMEOUT_MS,
            socketTimeout: EMAIL_TIMEOUT_MS,
        });
        this.cachedConfigurationKey = key;
        return this.cachedTransport;
    }

    private async send(
        operation: StudentEmailOperation,
        message: EmailContent,
        sensitiveValues: string[],
        requestId?: string
    ): Promise<void> {
        console.info("SMTP email delivery started", {
            provider: "SMTP",
            operation,
            stage: "provider_started",
            ...(requestId ? { requestId } : {}),
        });

        let configuration: SmtpConfiguration;
        try {
            configuration = getSmtpConfiguration(this.getEnvironment());
        } catch (error) {
            logSmtpConfigurationFailure(this, operation, requestId, error);
            throw error;
        }

        try {
            const result = await this.getTransport(configuration).sendMail({
                from: {
                    name: configuration.fromName,
                    address: configuration.fromEmail,
                },
                to: message.to,
                subject: message.subject,
                html: message.html,
                text: message.text,
            });
            const acceptedRecipients = getProperty(result, "accepted");
            const rejectedRecipients = getProperty(result, "rejected");
            const wasAccepted =
                Array.isArray(acceptedRecipients) &&
                acceptedRecipients.some((accepted) => {
                    if (typeof accepted === "string") {
                        return accepted.toLowerCase() === message.to.toLowerCase();
                    }
                    return (
                        typeof accepted === "object" &&
                        accepted !== null &&
                        "address" in accepted &&
                        typeof accepted.address === "string" &&
                        accepted.address.toLowerCase() === message.to.toLowerCase()
                    );
                });
            const wasRejected =
                Array.isArray(rejectedRecipients) &&
                rejectedRecipients.some((rejected) =>
                    String(rejected).toLowerCase().includes(message.to.toLowerCase())
                );
            if (!wasAccepted || wasRejected) {
                throw Object.assign(
                    new Error("SMTP server did not accept the recipient"),
                    { code: "EENVELOPE" }
                );
            }

            console.info("SMTP email delivery succeeded", {
                provider: "SMTP",
                operation,
                stage: "provider_succeeded",
                ...(requestId ? { requestId } : {}),
            });
        } catch (error) {
            logSmtpFailure(
                operation,
                error,
                [
                    configuration.user,
                    configuration.password,
                    configuration.fromEmail,
                    ...sensitiveValues,
                ],
                requestId
            );
            throw new StudentEmailDeliveryError();
        }
    }

    async sendOtpEmail(
        message: StudentInvitationOtpEmail,
        requestId?: string
    ): Promise<void> {
        await this.send(
            "otp",
            {
                to: message.recipient,
                ...buildStudentInvitationOtpEmail(message),
            },
            [message.recipient, message.code],
            requestId
        );
    }

    async sendInvitationEmail(
        message: StudentInvitationEmail,
        requestId?: string
    ): Promise<void> {
        await this.send(
            "invitation",
            {
                to: message.recipient,
                ...buildStudentInvitationEmail(message),
            },
            [
                message.recipient,
                message.studentName,
                message.workspaceName,
                message.registrationUrl,
            ],
            requestId
        );
    }
}

export const smtpStudentInvitationEmailProvider: StudentInvitationEmailProvider =
    new SmtpStudentInvitationEmailProvider();
