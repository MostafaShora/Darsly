export interface StartedStudentInvitationRedemption {
  redemptionId: string;
  claimToken: string;
}

export type StudentInvitationRedemptionState =
  'claimed' | 'otp_pending' | 'otp_verified' | 'approved' | 'rejected' | 'consumed';

export type StudentInvitationOtpStatus =
  'none' | 'sending' | 'sent' | 'failed' | 'locked' | 'verified';

export interface StudentInvitationRedemptionStatus {
  state: StudentInvitationRedemptionState;
  otpStatus: StudentInvitationOtpStatus;
  otpVerifiedAt: string | null;
}

export interface StudentInvitationMessageResponse {
  message: string;
}

export type StudentInvitationStatus =
  | 'active'
  | 'expired'
  | 'revoked'
  | 'consumed';

export interface StudentInvitation {
  id: string;
  workspaceId: string;
  studentId: string;
  status: StudentInvitationStatus;
  expiresAt: string;
  revokedAt: string | null;
  createdAt: string;
  updatedAt: string;
  invitationSecret?: string;
  reused?: boolean;
}

export interface StudentInvitationPage {
  items: StudentInvitation[];
  pagination: {
    page: number;
    pageSize: number;
    totalItems: number;
    totalPages: number;
  };
}

export interface StudentInvitationApprovalRequest {
  redemptionId: string;
  studentId: string;
  studentName: string;
  email: string | null;
  emailVerified: boolean;
  status: 'pending';
  verifiedAt: string | null;
  requestedAt: string;
}

export interface StudentInvitationApprovalPage {
  items: StudentInvitationApprovalRequest[];
  pagination: {
    page: number;
    pageSize: number;
    totalItems: number;
    totalPages: number;
  };
}
