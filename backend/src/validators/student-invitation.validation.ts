import { z } from "zod";
import {
    objectIdSchema,
    paginationQueryFields,
} from "./common.validation";

export const createStudentInvitationSchema = z.object({
    studentId: objectIdSchema,
    replaceActive: z.boolean().optional().default(false),
});

export const studentInvitationListQuerySchema = z.object({
    ...paginationQueryFields,
    studentId: objectIdSchema.optional(),
});

export const studentInvitationParamsSchema = z.object({
    invitationId: objectIdSchema,
});

export const sendStudentInvitationEmailSchema = z.object({
    invitationSecret: z.string().regex(/^[a-f0-9]{64}$/i),
    registrationUrl: z.string().url().max(2048).optional(),
});

export type CreateStudentInvitationInput = z.infer<
    typeof createStudentInvitationSchema
>;
export type StudentInvitationListQuery = z.infer<
    typeof studentInvitationListQuerySchema
>;
export type SendStudentInvitationEmailInput = z.infer<
    typeof sendStudentInvitationEmailSchema
>;
