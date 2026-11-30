import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormBuilder, FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { debounceTime, distinctUntilChanged, map } from 'rxjs/operators';
import { RELATIONSHIP_OPTIONS, STUDENT_STATUS_OPTIONS } from '../../core/models/people.constants';
import {
  Guardian,
  RelationshipType,
  Student,
  StudentGuardianLink,
  StudentStatus,
  StudentWrite,
} from '../../core/models/people.models';
import { trimmedMinLength } from '../../core/utils/form-validators';
import { getApiErrorMessage } from '../../core/utils/api-error';
import { PeopleService } from '../../core/services/people.service';
import { WorkspaceService } from '../../core/services/workspace.service';
import { WorkspaceSelectorComponent } from '../workspace/workspace-selector.component';
import { CustomSelectComponent } from '../../shared/components/custom-select/custom-select.component';
import { StudentInvitationService } from '../../core/services/student-invitation.service';
import { StudentInvitation } from '../../core/models/student-invitation.models';

@Component({
  selector: 'app-students',
  standalone: true,
  imports: [CustomSelectComponent, ReactiveFormsModule, RouterLink, WorkspaceSelectorComponent, DatePipe],
  templateUrl: './students.component.html',
})
export class StudentsComponent {
  private readonly formBuilder = inject(FormBuilder);
  private readonly peopleService = inject(PeopleService);
  private readonly workspaceService = inject(WorkspaceService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly invitationService = inject(StudentInvitationService);

  readonly statuses = STUDENT_STATUS_OPTIONS;
  readonly relationships = RELATIONSHIP_OPTIONS;
  readonly search = new FormControl('', { nonNullable: true });
  readonly statusFilter = new FormControl<StudentStatus | ''>('', { nonNullable: true });
  readonly guardianSearch = new FormControl('', { nonNullable: true });
  readonly studentForm = this.formBuilder.nonNullable.group({
    name: ['', [Validators.required, trimmedMinLength(2), Validators.maxLength(120)]],
    phone: ['', Validators.maxLength(25)],
    email: ['', [Validators.email, Validators.maxLength(254)]],
    schoolName: ['', Validators.maxLength(150)],
    grade: ['', Validators.maxLength(80)],
    status: ['active' as StudentStatus, Validators.required],
    notes: ['', Validators.maxLength(2000)],
  });
  readonly linkForm = this.formBuilder.nonNullable.group({
    guardianId: ['', Validators.required],
    relationship: ['other' as RelationshipType, Validators.required],
    isPrimary: [false],
    receivesNotifications: [true],
  });
  readonly linkEditForm = this.formBuilder.nonNullable.group({
    relationship: ['other' as RelationshipType, Validators.required],
    isPrimary: [false],
    receivesNotifications: [true],
  });

  readonly studentId = signal<string | null>(null);
  readonly isCreating = signal(false);
  readonly isEditing = signal(false);
  readonly isDetailView = computed(() => this.isCreating() || !!this.studentId());
  readonly student = signal<Student | null>(null);
  readonly students = signal<Student[]>([]);
  readonly guardians = signal<StudentGuardianLink[]>([]);
  readonly guardianOptions = signal<Guardian[]>([]);
  readonly selectedLink = signal<StudentGuardianLink | null>(null);
  readonly pagination = signal({ page: 1, pageSize: 20, totalItems: 0, totalPages: 0 });
  readonly guardianPagination = signal({ page: 1, pageSize: 20, totalItems: 0, totalPages: 0 });
  readonly loading = signal(false);
  readonly detailsLoading = signal(false);
  readonly guardiansLoading = signal(false);
  readonly guardianLinksLoading = signal(false);
  readonly workspaceLoading = signal(true);
  readonly hasWorkspace = signal(false);
  readonly submitting = signal(false);
  readonly linking = signal(false);
  readonly savingLink = signal(false);
  readonly removingGuardianId = signal<string | null>(null);
  readonly linkFormOpen = signal(false);
  readonly linkEditOpen = signal(false);
  readonly error = signal('');
  readonly success = signal('');
  readonly invitationDialogOpen = signal(false);
  readonly invitationLoading = signal(false);
  readonly invitationSending = signal(false);
  readonly invitationCopying = signal(false);
  readonly invitationRevoking = signal(false);
  readonly invitationMessage = signal('');
  readonly invitationError = signal('');
  readonly currentInvitation = signal<StudentInvitation | null>(null);
  readonly invitationSecret = signal('');
  readonly invitationUrl = signal('');

  private workspaceId = '';
  private listRequest = 0;
  private detailRequest = 0;
  private guardianRequest = 0;
  private guardianOptionsRequest = 0;

  constructor() {
    this.route.paramMap
      .pipe(
        map((params) => params.get('studentId')),
        distinctUntilChanged(),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((routeId) => {
        this.isCreating.set(routeId === 'new');
        this.studentId.set(routeId && routeId !== 'new' ? routeId : null);
        this.isEditing.set(routeId === 'new');
        this.linkFormOpen.set(false);
        this.linkEditOpen.set(false);
        this.success.set('');
        if (this.workspaceId) this.loadCurrentRoute();
      });

    this.search.valueChanges
      .pipe(debounceTime(250), distinctUntilChanged(), takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        this.pagination.update((value) => ({ ...value, page: 1 }));
        this.loadStudents();
      });

    this.statusFilter.valueChanges
      .pipe(distinctUntilChanged(), takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        this.pagination.update((value) => ({ ...value, page: 1 }));
        this.loadStudents();
      });

    this.guardianSearch.valueChanges
      .pipe(debounceTime(250), distinctUntilChanged(), takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.loadGuardianOptions(1));

    const activeWorkspace$ =
      this.workspaceService.watchActiveWorkspace?.() ??
      this.workspaceService.getActiveWorkspace();
    activeWorkspace$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (workspace) => {
          this.workspaceLoading.set(false);
          if (!workspace?._id) {
            if (this.workspaceId) this.resetWorkspaceData();
            this.workspaceId = '';
            this.hasWorkspace.set(false);
            this.error.set('اختر مساحة عمل نشطة من القائمة أعلاه.');
            return;
          }
          if (this.workspaceId && this.workspaceId !== workspace._id) {
            this.resetWorkspaceData();
          }
          this.hasWorkspace.set(true);
          this.workspaceId = workspace._id;
          this.loadCurrentRoute();
        },
        error: (error: unknown) => {
          this.workspaceLoading.set(false);
          this.error.set(getApiErrorMessage(error, 'تعذر تحميل مساحة العمل.'));
        },
      });
  }

  loadCurrentRoute(): void {
    this.error.set('');
    if (this.isCreating()) {
      this.student.set(null);
      this.guardians.set([]);
      this.studentForm.reset(this.emptyStudent());
      this.detailsLoading.set(false);
      return;
    }

    const id = this.studentId();
    if (id) {
      this.loadStudentDetails(id);
      return;
    }

    this.student.set(null);
    this.loadStudents();
  }

  loadStudents(page = this.pagination().page): void {
    if (!this.workspaceId || this.isDetailView()) return;

    const requestId = ++this.listRequest;
    this.loading.set(true);
    this.error.set('');
    this.peopleService
      .listStudents(this.workspaceId, {
        page,
        pageSize: this.pagination().pageSize,
        search: this.search.value.trim() || undefined,
        status: this.statusFilter.value || undefined,
      })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (result) => {
          if (requestId !== this.listRequest) return;
          this.students.set(result.items);
          this.pagination.set(result.pagination);
          this.loading.set(false);
        },
        error: (error: unknown) => {
          if (requestId !== this.listRequest) return;
          this.loading.set(false);
          this.error.set(getApiErrorMessage(error, 'تعذر تحميل قائمة الطلاب.'));
        },
      });
  }

  changePage(page: number): void {
    const pagination = this.pagination();
    if (page < 1 || page > pagination.totalPages || page === pagination.page) return;
    this.pagination.update((value) => ({ ...value, page }));
    this.loadStudents(page);
  }

  beginEdit(): void {
    const student = this.student();
    if (!student) return;
    this.studentForm.reset({
      name: student.name,
      phone: student.phone ?? '',
      email: student.email ?? '',
      schoolName: student.schoolName,
      grade: student.grade,
      status: student.status,
      notes: student.notes,
    });
    this.isEditing.set(true);
    this.success.set('');
  }

  cancelEdit(): void {
    if (this.isCreating()) {
      void this.router.navigateByUrl('/students');
      return;
    }
    this.isEditing.set(false);
    this.error.set('');
  }

  submitStudent(): void {
    this.studentForm.markAllAsTouched();
    if (this.studentForm.invalid || this.submitting()) return;

    const value = this.studentForm.getRawValue();
    const input: StudentWrite = {
      name: value.name.trim(),
      phone: value.phone.trim() || null,
      email: value.email.trim().toLowerCase() || null,
      schoolName: value.schoolName.trim(),
      grade: value.grade.trim(),
      status: value.status,
      notes: value.notes.trim(),
    };

    this.submitting.set(true);
    this.error.set('');
    this.success.set('');
    const studentId = this.studentId();
    const request = this.isCreating()
      ? this.peopleService.createStudent(this.workspaceId, input)
      : studentId
        ? this.peopleService.updateStudent(this.workspaceId, studentId, input)
        : null;

    if (!request) {
      this.submitting.set(false);
      this.error.set('تعذر تحديد الطالب المطلوب.');
      return;
    }

    request.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (savedStudent) => {
        this.submitting.set(false);
        this.student.set(savedStudent);
        this.isEditing.set(false);
        this.isCreating.set(false);
        this.success.set('تم حفظ بيانات الطالب بنجاح.');
        if (studentId) {
          this.loadStudentGuardians(studentId);
        } else {
          void this.router.navigateByUrl(`/students/${encodeURIComponent(savedStudent.id)}`);
        }
      },
      error: (error: unknown) => {
        this.submitting.set(false);
        this.error.set(getApiErrorMessage(error, 'تعذر حفظ بيانات الطالب.'));
      },
    });
  }

  openInvitation(): void {
    const current = this.student();
    if (!current) return;
    if (!current.email?.trim()) {
      this.error.set('أضف بريدًا إلكترونيًا صالحًا للطالب قبل إرسال الدعوة.');
      return;
    }

    this.invitationDialogOpen.set(true);
    this.invitationError.set('');
    this.invitationMessage.set('');
    this.invitationSecret.set('');
    this.invitationUrl.set('');
    this.loadInvitationForStudent(current.id);
  }

  closeInvitation(): void {
    if (this.invitationSending() || this.invitationRevoking()) return;
    this.invitationDialogOpen.set(false);
    this.invitationSecret.set('');
    this.invitationUrl.set('');
  }

  private loadInvitationForStudent(studentId: string): void {
    this.invitationLoading.set(true);
    this.invitationService
      .listTeacherInvitations(this.workspaceId, studentId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (page) => {
          const latest = page.items[0] ?? null;
          this.currentInvitation.set(latest);
          this.invitationLoading.set(false);
          this.invitationMessage.set(
            latest
              ? this.invitationStatusLabel(latest.status)
              : 'لم يتم إرسال دعوة لهذا الطالب بعد.',
          );
        },
        error: (error: unknown) => {
          this.invitationLoading.set(false);
          this.invitationError.set(getApiErrorMessage(error, 'تعذر تحميل حالة الدعوة.'));
        },
      });
  }

  createInvitation(replaceActive = false): void {
    const current = this.student();
    if (!current || this.invitationLoading()) return;
    if (!current.email?.trim()) {
      this.invitationError.set('لا يمكن إنشاء دعوة لطالب بلا بريد إلكتروني صالح.');
      return;
    }

    this.invitationLoading.set(true);
    this.invitationError.set('');
    this.invitationService
      .createTeacherInvitation(this.workspaceId, current.id, replaceActive)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (invitation) => {
          this.currentInvitation.set(invitation);
          this.invitationLoading.set(false);
          if (invitation.invitationSecret) {
            this.invitationSecret.set(invitation.invitationSecret);
            this.invitationUrl.set(
              `${globalThis.location.origin}/sign-up/student?secret=${encodeURIComponent(invitation.invitationSecret)}`,
            );
          } else {
            this.invitationSecret.set('');
            this.invitationUrl.set('');
          }
          this.invitationMessage.set(
            invitation.reused
              ? 'تمت إعادة استخدام الدعوة النشطة الحالية.'
              : 'تم إنشاء الدعوة بنجاح.',
          );
        },
        error: (error: unknown) => {
          this.invitationLoading.set(false);
          this.invitationError.set(getApiErrorMessage(error, 'تعذر إنشاء الدعوة.'));
        },
      });
  }

  async copyInvitationLink(): Promise<void> {
    const url = this.invitationUrl();
    if (!url || this.invitationCopying()) return;
    this.invitationCopying.set(true);
    this.invitationError.set('');
    try {
      await navigator.clipboard.writeText(url);
      this.invitationMessage.set('تم نسخ رابط الدعوة.');
    } catch {
      this.invitationError.set('تعذر نسخ الرابط تلقائيًا. يمكنك نسخه من حقل الرابط.');
    } finally {
      this.invitationCopying.set(false);
    }
  }

  sendInvitationEmail(): void {
    const current = this.student();
    const invitation = this.currentInvitation();
    const secret = this.invitationSecret();
    if (!current || !invitation || !secret || this.invitationSending()) return;
    this.invitationSending.set(true);
    this.invitationError.set('');
    this.invitationService
      .sendTeacherInvitationEmail(this.workspaceId, invitation.id, secret)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.invitationSending.set(false);
          this.invitationMessage.set(`تم إرسال الدعوة إلى ${current.email}.`);
        },
        error: (error: unknown) => {
          this.invitationSending.set(false);
          this.invitationError.set(getApiErrorMessage(error, 'تعذر إرسال الدعوة بالبريد.'));
        },
      });
  }

  revokeInvitation(): void {
    const invitation = this.currentInvitation();
    if (!invitation || this.invitationRevoking()) return;
    if (!window.confirm('هل تريد إلغاء الدعوة الحالية؟ لن تصبح صالحة للاستخدام.')) return;
    this.invitationRevoking.set(true);
    this.invitationError.set('');
    this.invitationService
      .revokeTeacherInvitation(this.workspaceId, invitation.id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (updated) => {
          this.invitationRevoking.set(false);
          this.currentInvitation.set(updated);
          this.invitationSecret.set('');
          this.invitationUrl.set('');
          this.invitationMessage.set('تم إلغاء الدعوة.');
        },
        error: (error: unknown) => {
          this.invitationRevoking.set(false);
          this.invitationError.set(getApiErrorMessage(error, 'تعذر إلغاء الدعوة.'));
        },
      });
  }

  invitationStatusLabel(status: StudentInvitation['status']): string {
    switch (status) {
      case 'active':
        return 'دعوة نشطة';
      case 'expired':
        return 'انتهت صلاحية الدعوة';
      case 'revoked':
        return 'تم إلغاء الدعوة';
      case 'consumed':
        return 'تم استخدام الدعوة';
    }
  }

  openLinkForm(): void {
    this.error.set('');
    this.success.set('');
    this.selectedLink.set(null);
    this.linkForm.reset({
      guardianId: '',
      relationship: 'other',
      isPrimary: false,
      receivesNotifications: true,
    });
    this.linkEditOpen.set(false);
    this.linkFormOpen.set(true);
    this.loadGuardianOptions(1);
  }

  selectGuardian(guardian: Guardian): void {
    if (this.isGuardianLinked(guardian.id)) {
      this.linkForm.controls.guardianId.setValue('');
      this.linkForm.controls.guardianId.markAsTouched();
      this.error.set('ولي الأمر مرتبط بالفعل بهذا الطالب.');
      return;
    }

    this.linkForm.controls.guardianId.setValue(guardian.id);
    this.linkForm.controls.guardianId.markAsTouched();
  }

  isGuardianLinked(guardianId: string): boolean {
    return this.guardians().some((link) => link.guardian.id === guardianId);
  }

  selectedGuardianName(): string {
    const selectedId = this.linkForm.controls.guardianId.value;
    return this.guardianOptions().find((guardian) => guardian.id === selectedId)?.name ?? '';
  }

  loadGuardianOptions(page: number): void {
    if (!this.workspaceId || !this.linkFormOpen()) return;
    const requestId = ++this.guardianOptionsRequest;
    this.guardiansLoading.set(true);
    this.peopleService
      .listGuardians(this.workspaceId, {
        page,
        pageSize: this.guardianPagination().pageSize,
        search: this.guardianSearch.value.trim() || undefined,
      })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (result) => {
          if (requestId !== this.guardianOptionsRequest) return;
          this.guardianOptions.set(result.items);
          this.guardianPagination.set(result.pagination);
          this.guardiansLoading.set(false);
        },
        error: (error: unknown) => {
          if (requestId !== this.guardianOptionsRequest) return;
          this.guardiansLoading.set(false);
          this.error.set(getApiErrorMessage(error, 'تعذر تحميل قائمة أولياء الأمور.'));
        },
      });
  }

  changeGuardianPage(page: number): void {
    const pagination = this.guardianPagination();
    if (page < 1 || page > pagination.totalPages || page === pagination.page) return;
    this.loadGuardianOptions(page);
  }

  linkSelectedGuardian(): void {
    this.linkForm.markAllAsTouched();
    if (this.linkForm.invalid || this.linking()) return;
    const studentId = this.studentId();
    if (!studentId) return;
    const guardianId = this.linkForm.controls.guardianId.value;
    if (this.isGuardianLinked(guardianId)) {
      this.error.set('ولي الأمر مرتبط بالفعل بهذا الطالب.');
      return;
    }

    this.linking.set(true);
    this.error.set('');
    this.success.set('');
    this.peopleService
      .linkGuardian(this.workspaceId, studentId, this.linkForm.getRawValue())
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (link) => {
          this.linking.set(false);
          this.guardians.update((current) =>
            current.some((existing) => existing.guardian.id === link.guardian.id)
              ? current
              : [...current, link],
          );
          this.linkFormOpen.set(false);
          this.success.set('تم ربط ولي الأمر بالطالب.');
          this.loadStudentGuardians(studentId);
        },
        error: (error: unknown) => {
          this.linking.set(false);
          this.error.set(getApiErrorMessage(error, 'تعذر ربط ولي الأمر.'));
        },
      });
  }

  editRelationship(link: StudentGuardianLink): void {
    this.selectedLink.set(link);
    this.linkEditForm.reset({
      relationship: link.relationship,
      isPrimary: link.isPrimary,
      receivesNotifications: link.receivesNotifications,
    });
    this.linkFormOpen.set(false);
    this.linkEditOpen.set(true);
    this.error.set('');
  }

  saveRelationship(): void {
    this.linkEditForm.markAllAsTouched();
    if (this.linkEditForm.invalid || this.savingLink()) return;
    const studentId = this.studentId();
    const link = this.selectedLink();
    if (!studentId || !link) return;

    this.savingLink.set(true);
    this.error.set('');
    this.peopleService
      .updateStudentGuardian(
        this.workspaceId,
        studentId,
        link.guardian.id,
        this.linkEditForm.getRawValue(),
      )
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.savingLink.set(false);
          this.linkEditOpen.set(false);
          this.selectedLink.set(null);
          this.success.set('تم تحديث علاقة ولي الأمر.');
          this.loadStudentGuardians(studentId);
        },
        error: (error: unknown) => {
          this.savingLink.set(false);
          this.error.set(getApiErrorMessage(error, 'تعذر تحديث العلاقة.'));
        },
      });
  }

  removeRelationship(link: StudentGuardianLink): void {
    const confirmed = window.confirm(
      `هل تريد إزالة ${link.guardian.name} من قائمة أولياء هذا الطالب؟`,
    );
    const studentId = this.studentId();
    if (!confirmed || !studentId || this.removingGuardianId()) return;

    this.removingGuardianId.set(link.guardian.id);
    this.error.set('');
    this.success.set('');
    this.peopleService
      .unlinkGuardian(this.workspaceId, studentId, link.guardian.id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.removingGuardianId.set(null);
          this.success.set('تمت إزالة العلاقة. لم يتم حذف ملف ولي الأمر.');
          this.loadStudentGuardians(studentId);
        },
        error: (error: unknown) => {
          this.removingGuardianId.set(null);
          this.error.set(getApiErrorMessage(error, 'تعذر إزالة العلاقة.'));
        },
      });
  }

  closeRelationshipForms(): void {
    this.linkFormOpen.set(false);
    this.linkEditOpen.set(false);
    this.selectedLink.set(null);
  }

  statusLabel(status: StudentStatus): string {
    return STUDENT_STATUS_OPTIONS.find((item) => item.value === status)?.label ?? status;
  }

  relationshipLabel(relationship: RelationshipType): string {
    return RELATIONSHIP_OPTIONS.find((item) => item.value === relationship)?.label ?? relationship;
  }

  private loadStudentDetails(studentId: string): void {
    const requestId = ++this.detailRequest;
    this.detailsLoading.set(true);
    this.student.set(null);
    this.peopleService
      .getStudent(this.workspaceId, studentId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (student) => {
          if (requestId !== this.detailRequest) return;
          this.student.set(student);
          this.detailsLoading.set(false);
          this.loadStudentGuardians(studentId);
        },
        error: (error: unknown) => {
          if (requestId !== this.detailRequest) return;
          this.detailsLoading.set(false);
          this.error.set(getApiErrorMessage(error, 'تعذر تحميل بيانات الطالب.'));
        },
      });
  }

  private loadStudentGuardians(studentId: string): void {
    const requestId = ++this.guardianRequest;
    this.guardianLinksLoading.set(true);
    this.peopleService
      .listStudentGuardians(this.workspaceId, studentId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (guardians) => {
          if (requestId === this.guardianRequest) {
            this.guardians.set(guardians);
            this.guardianLinksLoading.set(false);
          }
        },
        error: (error: unknown) => {
          if (requestId === this.guardianRequest) {
            this.guardianLinksLoading.set(false);
            this.error.set(getApiErrorMessage(error, 'تعذر تحميل روابط أولياء الأمور.'));
          }
        },
      });
  }

  private resetWorkspaceData(): void {
    this.listRequest += 1;
    this.detailRequest += 1;
    this.guardianRequest += 1;
    this.guardianOptionsRequest += 1;
    this.students.set([]);
    this.student.set(null);
    this.guardians.set([]);
    this.guardianOptions.set([]);
    this.selectedLink.set(null);
    this.pagination.set({ page: 1, pageSize: 20, totalItems: 0, totalPages: 0 });
    this.guardianPagination.set({ page: 1, pageSize: 20, totalItems: 0, totalPages: 0 });
    this.studentForm.reset(this.emptyStudent());
    this.linkForm.reset({
      guardianId: '',
      relationship: 'other',
      isPrimary: false,
      receivesNotifications: true,
    });
    this.linkEditForm.reset({
      relationship: 'other',
      isPrimary: false,
      receivesNotifications: true,
    });
    this.linkFormOpen.set(false);
    this.linkEditOpen.set(false);
    this.loading.set(false);
    this.detailsLoading.set(false);
    this.guardiansLoading.set(false);
    this.guardianLinksLoading.set(false);
    this.error.set('');
    this.success.set('');
    this.invitationDialogOpen.set(false);
    this.invitationLoading.set(false);
    this.invitationSending.set(false);
    this.invitationCopying.set(false);
    this.invitationRevoking.set(false);
    this.currentInvitation.set(null);
    this.invitationSecret.set('');
    this.invitationUrl.set('');
    this.invitationMessage.set('');
    this.invitationError.set('');
  }

  private emptyStudent(): {
    name: string;
    phone: string;
    email: string;
    schoolName: string;
    grade: string;
    status: StudentStatus;
    notes: string;
  } {
    return {
      name: '',
      phone: '',
      email: '',
      schoolName: '',
      grade: '',
      status: 'active',
      notes: '',
    };
  }
}
