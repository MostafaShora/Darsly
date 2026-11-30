import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import { environment } from '../../../environments/environment';
import {
  StartedStudentInvitationRedemption,
  StudentInvitationMessageResponse,
  StudentInvitationRedemptionStatus,
  StudentInvitation,
  StudentInvitationPage,
  StudentInvitationApprovalPage,
} from '../models/student-invitation.models';

interface ApiResponse<T> {
  message: string;
  data: T;
}

@Injectable({ providedIn: 'root' })
export class StudentInvitationService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${environment.apiBaseUrl}/student-invitation-redemptions`;
  private readonly workspacesBaseUrl = `${environment.apiBaseUrl}/workspaces`;

  createTeacherInvitation(
    workspaceId: string,
    studentId: string,
    replaceActive = false,
  ) {
    return this.http
      .post<ApiResponse<StudentInvitation & { invitationSecret?: string; reused?: boolean }>>(
        `${this.workspacesBaseUrl}/${encodeURIComponent(workspaceId)}/student-invitations`,
        { studentId, replaceActive },
        { withCredentials: true },
      )
      .pipe(map((response) => response.data));
  }

  listTeacherInvitations(
    workspaceId: string,
    studentId?: string,
  ): Observable<StudentInvitationPage> {
    const params = new URLSearchParams({ page: '1', pageSize: '20' });
    if (studentId) params.set('studentId', studentId);
    return this.http
      .get<ApiResponse<StudentInvitationPage>>(
        `${this.workspacesBaseUrl}/${encodeURIComponent(workspaceId)}/student-invitations?${params}`,
        { withCredentials: true },
      )
      .pipe(map((response) => response.data));
  }

  revokeTeacherInvitation(workspaceId: string, invitationId: string) {
    return this.http
      .patch<ApiResponse<StudentInvitation>>(
        `${this.workspacesBaseUrl}/${encodeURIComponent(workspaceId)}/student-invitations/${encodeURIComponent(invitationId)}/revoke`,
        null,
        { withCredentials: true },
      )
      .pipe(map((response) => response.data));
  }

  sendTeacherInvitationEmail(
    workspaceId: string,
    invitationId: string,
    invitationSecret: string,
  ) {
    return this.http.post<StudentInvitationMessageResponse & { data?: { delivered: boolean } }>(
      `${this.workspacesBaseUrl}/${encodeURIComponent(workspaceId)}/student-invitations/${encodeURIComponent(invitationId)}/send-email`,
      {
        invitationSecret,
        registrationUrl: globalThis.location?.origin,
      },
      { withCredentials: true },
    );
  }

  listApprovalRequests(
    workspaceId: string,
    page = 1,
  ): Observable<StudentInvitationApprovalPage> {
    return this.http
      .get<ApiResponse<StudentInvitationApprovalPage>>(
        `${this.workspacesBaseUrl}/${encodeURIComponent(workspaceId)}/student-invitation-approvals?page=${page}&pageSize=20`,
        { withCredentials: true },
      )
      .pipe(map((response) => response.data));
  }

  approveRequest(workspaceId: string, redemptionId: string) {
    return this.http.post<StudentInvitationMessageResponse & { data?: { state: string } }>(
      `${this.workspacesBaseUrl}/${encodeURIComponent(workspaceId)}/student-invitation-approvals/${encodeURIComponent(redemptionId)}/approve`,
      null,
      { withCredentials: true },
    );
  }

  rejectRequest(workspaceId: string, redemptionId: string) {
    return this.http.post<StudentInvitationMessageResponse>(
      `${this.workspacesBaseUrl}/${encodeURIComponent(workspaceId)}/student-invitation-approvals/${encodeURIComponent(redemptionId)}/reject`,
      null,
      { withCredentials: true },
    );
  }

  start(invitationSecret: string): Observable<StartedStudentInvitationRedemption> {
    return this.http
      .post<ApiResponse<StartedStudentInvitationRedemption>>(
        this.baseUrl,
        { invitationSecret },
        { withCredentials: true },
      )
      .pipe(map((response) => response.data));
  }

  requestOtp(
    redemptionId: string,
    claimToken: string,
  ): Observable<StudentInvitationMessageResponse> {
    return this.http.post<StudentInvitationMessageResponse>(
      `${this.baseUrl}/${redemptionId}/otp`,
      { claimToken },
      { withCredentials: true },
    );
  }

  verifyOtp(
    redemptionId: string,
    claimToken: string,
    otp: string,
  ): Observable<StudentInvitationMessageResponse> {
    return this.http.post<StudentInvitationMessageResponse>(
      `${this.baseUrl}/${redemptionId}/verify`,
      { claimToken, otp },
      { withCredentials: true },
    );
  }

  completeRegistration(
    redemptionId: string,
    claimToken: string,
    password: string,
  ): Observable<StudentInvitationMessageResponse> {
    return this.http.post<StudentInvitationMessageResponse>(
      `${this.baseUrl}/${redemptionId}/register`,
      { claimToken, password },
      { withCredentials: true },
    );
  }

  claimExistingAccount(
    redemptionId: string,
    claimToken: string,
  ): Observable<StudentInvitationMessageResponse> {
    return this.http.post<StudentInvitationMessageResponse>(
      `${this.baseUrl}/${redemptionId}/claim-existing-account`,
      { claimToken },
      { withCredentials: true },
    );
  }

  getStatus(
    redemptionId: string,
    claimToken: string,
  ): Observable<StudentInvitationRedemptionStatus> {
    return this.http
      .post<ApiResponse<StudentInvitationRedemptionStatus>>(
        `${this.baseUrl}/${redemptionId}/status`,
        { claimToken },
        { withCredentials: true },
      )
      .pipe(map((response) => response.data));
  }
}
