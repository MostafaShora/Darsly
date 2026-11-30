import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { environment } from '../../../environments/environment';
import { StudentInvitationService } from './student-invitation.service';

describe('StudentInvitationService', () => {
  let service: StudentInvitationService;
  let httpTesting: HttpTestingController;
  const baseUrl = `${environment.apiBaseUrl}/student-invitation-redemptions`;
  const redemptionId = 'redemption-id';
  const claimToken = 'a'.repeat(64);

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(StudentInvitationService);
    httpTesting = TestBed.inject(HttpTestingController);
  });

  afterEach(() => httpTesting.verify());

  it('uses the existing invitation, OTP, registration, account-link, and status contracts', () => {
    service.start('b'.repeat(64)).subscribe();
    const start = httpTesting.expectOne(baseUrl);
    expect(start.request.method).toBe('POST');
    expect(start.request.body).toEqual({ invitationSecret: 'b'.repeat(64) });
    expect(start.request.withCredentials).toBe(true);
    start.flush({
      message: 'Student invitation redemption started',
      data: { redemptionId, claimToken },
    });

    service.requestOtp(redemptionId, claimToken).subscribe();
    const otp = httpTesting.expectOne(`${baseUrl}/${redemptionId}/otp`);
    expect(otp.request.body).toEqual({ claimToken });
    expect(otp.request.withCredentials).toBe(true);
    otp.flush({ message: 'If eligible, a verification code has been sent' });

    service.verifyOtp(redemptionId, claimToken, '123456').subscribe();
    const verify = httpTesting.expectOne(`${baseUrl}/${redemptionId}/verify`);
    expect(verify.request.body).toEqual({ claimToken, otp: '123456' });
    verify.flush({ message: 'Verification completed; teacher approval is required' });

    service.completeRegistration(redemptionId, claimToken, 'valid-password').subscribe();
    const register = httpTesting.expectOne(`${baseUrl}/${redemptionId}/register`);
    expect(register.request.body).toEqual({ claimToken, password: 'valid-password' });
    register.flush({ message: 'Student account created; teacher approval is required' });

    service.claimExistingAccount(redemptionId, claimToken).subscribe();
    const claim = httpTesting.expectOne(`${baseUrl}/${redemptionId}/claim-existing-account`);
    expect(claim.request.body).toEqual({ claimToken });
    expect(claim.request.withCredentials).toBe(true);
    claim.flush({ message: 'Account verified; teacher approval is required' });

    service.getStatus(redemptionId, claimToken).subscribe((status) => {
      expect(status.state).toBe('otp_verified');
      expect(status.otpStatus).toBe('verified');
    });
    const status = httpTesting.expectOne(`${baseUrl}/${redemptionId}/status`);
    expect(status.request.body).toEqual({ claimToken });
    status.flush({
      message: 'Student invitation redemption status retrieved',
      data: {
        state: 'otp_verified',
        otpStatus: 'verified',
        otpVerifiedAt: '2026-11-27T18:00:00.000Z',
      },
    });
  });

  it('uses Workspace teacher invitation and approval endpoints', () => {
    const workspaceId = 'workspace-1';
    const studentId = 'student-1';
    const workspacesUrl = `${environment.apiBaseUrl}/workspaces/${workspaceId}`;

    service.createTeacherInvitation(workspaceId, studentId).subscribe();
    const create = httpTesting.expectOne(`${workspacesUrl}/student-invitations`);
    expect(create.request.method).toBe('POST');
    expect(create.request.body).toEqual({ studentId, replaceActive: false });
    create.flush({
      message: 'Student invitation created successfully',
      data: {
        id: 'invitation-1',
        workspaceId,
        studentId,
        status: 'active',
        expiresAt: '2026-12-07T00:00:00.000Z',
        revokedAt: null,
        createdAt: '2026-11-30T00:00:00.000Z',
        updatedAt: '2026-11-30T00:00:00.000Z',
        reused: false,
        invitationSecret: 'b'.repeat(64),
      },
    });

    service.listApprovalRequests(workspaceId).subscribe();
    const requests = httpTesting.expectOne(
      `${workspacesUrl}/student-invitation-approvals?page=1&pageSize=20`,
    );
    expect(requests.request.method).toBe('GET');
    requests.flush({
      message: 'Student approval requests retrieved',
      data: {
        items: [],
        pagination: { page: 1, pageSize: 20, totalItems: 0, totalPages: 0 },
      },
    });

    service.approveRequest(workspaceId, 'redemption-1').subscribe();
    const approve = httpTesting.expectOne(
      `${workspacesUrl}/student-invitation-approvals/redemption-1/approve`,
    );
    expect(approve.request.method).toBe('POST');
    approve.flush({ message: 'Student access activated', data: { state: 'consumed' } });

    service.rejectRequest(workspaceId, 'redemption-1').subscribe();
    const reject = httpTesting.expectOne(
      `${workspacesUrl}/student-invitation-approvals/redemption-1/reject`,
    );
    expect(reject.request.method).toBe('POST');
    reject.flush({ message: 'Student invitation rejected' });
  });
});
