import { Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { StudentInvitationService } from '../../core/services/student-invitation.service';
import { WorkspaceService } from '../../core/services/workspace.service';
import { WorkspaceSelectorComponent } from '../workspace/workspace-selector.component';
import { getApiErrorMessage } from '../../core/utils/api-error';
import {
  StudentInvitationApprovalRequest,
  StudentInvitationApprovalPage,
} from '../../core/models/student-invitation.models';

@Component({
  selector: 'app-student-approvals',
  standalone: true,
  imports: [DatePipe, RouterLink, WorkspaceSelectorComponent],
  templateUrl: './student-approvals.component.html',
})
export class StudentApprovalsComponent {
  private readonly invitationService = inject(StudentInvitationService);
  private readonly workspaceService = inject(WorkspaceService);
  private readonly destroyRef = inject(DestroyRef);

  readonly loading = signal(true);
  readonly workspaceLoading = signal(true);
  readonly actioningId = signal<string | null>(null);
  readonly confirmation = signal<{ request: StudentInvitationApprovalRequest; action: 'approve' | 'reject' } | null>(null);
  readonly requests = signal<StudentInvitationApprovalRequest[]>([]);
  readonly pagination = signal({ page: 1, pageSize: 20, totalItems: 0, totalPages: 0 });
  readonly error = signal('');
  readonly success = signal('');
  private workspaceId = '';

  constructor() {
    this.workspaceService
      .watchActiveWorkspace()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (workspace) => {
          this.workspaceLoading.set(false);
          if (!workspace?._id) {
            this.workspaceId = '';
            this.requests.set([]);
            this.error.set('اختر مساحة عمل نشطة لعرض طلبات الانضمام.');
            this.loading.set(false);
            return;
          }
          if (this.workspaceId !== workspace._id) {
            this.workspaceId = workspace._id;
            this.loadRequests(1);
          }
        },
        error: (error: unknown) => {
          this.workspaceLoading.set(false);
          this.loading.set(false);
          this.error.set(getApiErrorMessage(error, 'تعذر تحميل مساحة العمل.'));
        },
      });
  }

  loadRequests(page = this.pagination().page): void {
    if (!this.workspaceId || this.actioningId()) return;
    this.loading.set(true);
    this.error.set('');
    this.success.set('');
    this.invitationService
      .listApprovalRequests(this.workspaceId, page)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (result: StudentInvitationApprovalPage) => {
          this.requests.set(result.items);
          this.pagination.set(result.pagination);
          this.loading.set(false);
        },
        error: (error: unknown) => {
          this.loading.set(false);
          this.error.set(getApiErrorMessage(error, 'تعذر تحميل طلبات انضمام الطلاب.'));
        },
      });
  }

  askConfirmation(request: StudentInvitationApprovalRequest, action: 'approve' | 'reject'): void {
    if (this.actioningId()) return;
    this.confirmation.set({ request, action });
  }

  cancelConfirmation(): void {
    if (this.actioningId()) return;
    this.confirmation.set(null);
  }

  confirmAction(): void {
    const pending = this.confirmation();
    if (!pending || this.actioningId()) return;
    const { request, action } = pending;
    this.actioningId.set(request.redemptionId);
    this.error.set('');
    this.success.set('');
    const operation =
      action === 'approve'
        ? this.invitationService.approveRequest(this.workspaceId, request.redemptionId)
        : this.invitationService.rejectRequest(this.workspaceId, request.redemptionId);

    operation.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        this.actioningId.set(null);
        this.confirmation.set(null);
        this.success.set(
          action === 'approve'
            ? `تمت الموافقة على طلب ${request.studentName}.`
            : `تم رفض طلب ${request.studentName}.`,
        );
        this.loadRequests(1);
      },
      error: (error: unknown) => {
        this.actioningId.set(null);
        this.confirmation.set(null);
        this.error.set(
          getApiErrorMessage(
            error,
            action === 'approve'
              ? 'تعذر الموافقة على الطلب.'
              : 'تعذر رفض الطلب.',
          ),
        );
      },
    });
  }

  changePage(page: number): void {
    const pagination = this.pagination();
    if (page < 1 || page > pagination.totalPages || page === pagination.page) return;
    this.loadRequests(page);
  }
}
