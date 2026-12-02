import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import {
  EntityManager,
  FindOptionsWhere,
  In,
  LessThanOrEqual,
  MoreThanOrEqual,
  Raw,
  Repository,
} from 'typeorm';
import { AreaService } from '../area/area.service';
import { AreaRole } from '../common/enums/area-role.enum';
import { PaginatedResponse } from '../common/interfaces/paginated-response.interface';
import { RequestAccessActor } from '../common/interfaces/request-access-actor.interface';
import { isUniqueViolation } from '../common/utils/database-errors.util';
import { parseAreaId } from '../common/utils/parse-area-id.util';
import {
  cleanText,
  normalizedSql,
  normalizeText,
} from '../common/utils/text-normalization.util';
import { MemberAvailabilityStatus } from '../members/enums/member-availability-status.enum';
import { MemberActivityStatus } from '../members/enums/member-activity-status.enum';
import { Member } from '../members/member.entity';
import { canViewInternalMemberFields } from '../members/utils/member-response.util';
import { MemberAvailabilityService } from '../members/member-availability.service';
import { MemberActivityService } from '../members/member-activity.service';
import { DEFAULT_PROJECT_PHASES } from './constants/default-project-phases.constant';
import { AddProjectMemberDto } from './dto/add-project-member.dto';
import { CreateProjectPhaseDto } from './dto/create-project-phase.dto';
import { CreateProjectLinkDto } from './dto/create-project-link.dto';
import { CreateProjectDto } from './dto/create-project.dto';
import { GetProjectsFilterDto } from './dto/get-projects-filter.dto';
import { ReorderProjectPhasesDto } from './dto/reorder-project-phases.dto';
import { UpdateProjectDto } from './dto/update-project.dto';
import { UpdateProjectMemberDto } from './dto/update-project-member.dto';
import { UpdateProjectPhaseDto } from './dto/update-project-phase.dto';
import { ProjectLabel } from './entities/project-label.entity';
import { ProjectLink } from './entities/project-link.entity';
import { ProjectMembership } from './entities/project-membership.entity';
import { ProjectPhase } from './entities/project-phase.entity';
import { Project } from './entities/project.entity';
import { ProjectStatus } from './enums/project-status.enum';
import { TaskAssignee } from '../tasks/entities/task-assignee.entity';
import { Task } from '../tasks/entities/task.entity';
import { TaskStatus } from '../tasks/enums/task-status.enum';
import { AuditService } from '../audit/audit.service';

@Injectable()
export class ProjectsService {
  constructor(
    @InjectRepository(Project)
    private readonly projectsRepository: Repository<Project>,
    @InjectRepository(ProjectPhase)
    private readonly projectPhasesRepository: Repository<ProjectPhase>,
    @InjectRepository(ProjectLabel)
    private readonly projectLabelsRepository: Repository<ProjectLabel>,
    @InjectRepository(ProjectLink)
    private readonly projectLinksRepository: Repository<ProjectLink>,
    @InjectRepository(ProjectMembership)
    private readonly projectMembershipsRepository: Repository<ProjectMembership>,
    @InjectRepository(Member)
    private readonly membersRepository: Repository<Member>,
    @InjectRepository(TaskAssignee)
    private readonly taskAssigneesRepository: Repository<TaskAssignee>,
    @InjectRepository(Task)
    private readonly tasksRepository: Repository<Task>,
    private readonly areaService: AreaService,
    private readonly auditService: AuditService,
    private readonly memberAvailabilityService: MemberAvailabilityService,
    private readonly memberActivityService: MemberActivityService,
  ) {}

  async create(
    createProjectDto: CreateProjectDto,
    accessActor: RequestAccessActor,
  ): Promise<Project> {
    this.validateDateRange(createProjectDto);
    this.assertAreaManagementAccess(createProjectDto.areaId, accessActor);

    const area = await this.areaService.findOne(createProjectDto.areaId);
    return this.projectsRepository.manager.transaction(
      async (entityManager) => {
        const projectsRepository = entityManager.getRepository(Project);
        const labels = await this.resolveLabels(
          createProjectDto.labels ?? [],
          entityManager.getRepository(ProjectLabel),
        );
        const project = projectsRepository.create({
          name: createProjectDto.name,
          description: createProjectDto.description ?? null,
          startDate: createProjectDto.startDate ?? null,
          endDate: createProjectDto.endDate ?? null,
          areaId: area.id,
          area,
          status: ProjectStatus.PLANNED,
          isArchived: false,
          labels,
        });
        const savedProject = await projectsRepository.save(project);

        savedProject.phases = await this.createDefaultPhases(
          savedProject,
          entityManager.getRepository(ProjectPhase),
        );
        savedProject.links = await this.replaceLinks(
          savedProject,
          createProjectDto.links ?? [],
          entityManager.getRepository(ProjectLink),
        );
        savedProject.labels = labels;
        this.attachProjectProgress(savedProject, []);

        if (accessActor) {
          await this.auditService.record(
            accessActor,
            {
              action: 'create',
              entityType: 'Project',
              entityId: savedProject.id,
              areaId: savedProject.areaId,
              metadata: { name: savedProject.name },
            },
            entityManager,
          );
        }

        return savedProject;
      },
    );
  }

  async findAll(
    filterDto: GetProjectsFilterDto = {},
    accessActor?: RequestAccessActor,
  ): Promise<PaginatedResponse<Project>> {
    this.validateDateRange({
      startDate: filterDto.dateFrom,
      endDate: filterDto.dateTo,
    });

    const page = filterDto.page ?? 1;
    const limit = filterDto.limit ?? 10;
    const skip = (page - 1) * limit;
    const where = this.buildProjectFilters(filterDto, accessActor);

    const [data, total] = await this.projectsRepository.findAndCount({
      where,
      relations: ['area', 'labels', 'links', 'memberships', 'phases'],
      order: { createdAt: 'DESC', phases: { orderIndex: 'ASC' } },
      skip,
      take: limit,
    });

    if (data.length > 0) {
      const projectIds = data.map((project) => project.id);
      const tasks = await this.tasksRepository.find({
        where: this.buildTaskProgressWhere(
          { projectId: In(projectIds) },
          accessActor?.snapshotAt,
        ),
        select: ['id', 'status', 'phaseId', 'projectId'],
      });
      const tasksByProject = new Map<number, Task[]>();
      for (const task of tasks) {
        const list = tasksByProject.get(task.projectId) ?? [];
        list.push(task);
        tasksByProject.set(task.projectId, list);
      }
      for (const project of data) {
        this.attachProjectProgress(
          project,
          tasksByProject.get(project.id) ?? [],
        );
      }
    }

    return {
      data,
      meta: {
        total,
        page,
        limit,
        lastPage: Math.ceil(total / limit),
      },
    };
  }

  async findMine(member: Member, snapshotAt?: Date) {
    // Project and membership timestamps use the database session's time zone.
    const cutoff = snapshotAt
      ? Raw(
          (column) =>
            `${column} <= CAST(CAST(:profileSnapshotAt AS timestamptz) AS timestamp)`,
          { profileSnapshotAt: snapshotAt.toISOString() },
        )
      : undefined;
    const snapshotFilters = cutoff
      ? { createdAt: cutoff, updatedAt: cutoff }
      : {};

    const memberships = await this.projectMembershipsRepository.find({
      where: {
        memberId: member.id,
        ...snapshotFilters,
        ...(snapshotAt && {
          project: {
            id: In(member.disabledAccessSnapshot?.projectIds ?? []),
            ...snapshotFilters,
          },
        }),
      },
      relations: { project: { area: true } },
      select: {
        id: true,
        role: true,
        project: {
          id: true,
          name: true,
          areaId: true,
          isArchived: true,
          status: true,
          area: { id: true, name: true },
        },
      },
      order: { project: { name: 'ASC', id: 'ASC' } },
    });

    return memberships.map(({ project, role }) => ({
      id: project.id,
      name: project.name,
      areaId: project.areaId,
      areaName: project.area?.name ?? null,
      isArchived: project.isArchived,
      status: project.status,
      role,
    }));
  }

  async findOne(id: number, accessActor: RequestAccessActor): Promise<Project> {
    const project = await this.findProjectDetails(id, accessActor);
    this.assertProjectReadAccess(project, accessActor);
    this.limitProjectTeamMemberFields(project, accessActor);

    return project;
  }

  private async findProjectDetails(
    id: number,
    accessActor?: RequestAccessActor,
    entityManager?: EntityManager,
  ): Promise<Project> {
    const repository =
      entityManager?.getRepository(Project) ?? this.projectsRepository;
    const project = await repository.findOne({
      where: { id },
      relations: [
        'area',
        'phases',
        'labels',
        'links',
        'memberships',
        'memberships.member',
      ],
      order: {
        phases: {
          orderIndex: 'ASC',
        },
      },
    });

    if (!project) {
      throw new NotFoundException(`Project with ID ${id} not found`);
    }

    this.sortMembershipsByActivity(project);

    const tasksRepository =
      entityManager?.getRepository(Task) ?? this.tasksRepository;
    const tasks = await tasksRepository.find({
      where: this.buildTaskProgressWhere(
        { projectId: id },
        accessActor?.snapshotAt,
      ),
      select: ['id', 'status', 'phaseId', 'projectId'],
    });
    this.attachProjectProgress(project, tasks);

    return project;
  }

  async update(
    id: number,
    updateProjectDto: UpdateProjectDto,
    accessActor: RequestAccessActor,
  ): Promise<Project> {
    const hasUpdates = Object.values(updateProjectDto).some(
      (value) => value !== undefined,
    );

    if (!hasUpdates) {
      throw new BadRequestException(
        'At least one project field must be provided',
      );
    }

    await this.projectsRepository.manager.transaction(async (entityManager) => {
      const projectsRepository = entityManager.getRepository(Project);
      const project = await this.findProjectForUpdate(
        id,
        projectsRepository,
        accessActor,
      );
      const startDate =
        updateProjectDto.startDate !== undefined
          ? updateProjectDto.startDate
          : project.startDate;
      const endDate =
        updateProjectDto.endDate !== undefined
          ? updateProjectDto.endDate
          : project.endDate;

      this.validateDateRange({ startDate, endDate });

      if (updateProjectDto.areaId !== undefined) {
        this.assertAreaManagementAccess(updateProjectDto.areaId, accessActor);
      }

      const area =
        updateProjectDto.areaId !== undefined
          ? await this.areaService.findOne(
              updateProjectDto.areaId,
              entityManager,
            )
          : project.area;

      if (
        updateProjectDto.areaId !== undefined &&
        updateProjectDto.areaId !== project.areaId
      ) {
        await this.assertTeamBelongsToArea(
          project.id,
          updateProjectDto.areaId,
          entityManager.getRepository(ProjectMembership),
        );
      }

      if (updateProjectDto.name !== undefined) {
        project.name = updateProjectDto.name;
      }
      if (updateProjectDto.description !== undefined) {
        project.description = updateProjectDto.description;
      }
      if (updateProjectDto.startDate !== undefined) {
        project.startDate = updateProjectDto.startDate;
      }
      if (updateProjectDto.endDate !== undefined) {
        project.endDate = updateProjectDto.endDate;
      }
      if (updateProjectDto.areaId !== undefined) {
        project.areaId = area.id;
        project.area = area;
      }
      if (updateProjectDto.status !== undefined) {
        project.status = updateProjectDto.status;
      }
      if (updateProjectDto.labels !== undefined) {
        project.labels = await this.resolveLabels(
          updateProjectDto.labels,
          entityManager.getRepository(ProjectLabel),
        );
      }

      const savedProject = await projectsRepository.save(project);

      if (updateProjectDto.status !== undefined) {
        await this.memberActivityService.refreshProjectMembers(
          savedProject.id,
          entityManager,
        );
        await this.memberAvailabilityService.refreshProjectMembers(
          savedProject.id,
          entityManager,
        );
      }

      if (updateProjectDto.links !== undefined) {
        await this.replaceLinks(
          project,
          updateProjectDto.links,
          entityManager.getRepository(ProjectLink),
          true,
        );
      }

      if (accessActor) {
        await this.auditService.record(
          accessActor,
          {
            action: 'update',
            entityType: 'Project',
            entityId: savedProject.id,
            areaId: savedProject.areaId,
            metadata: { name: savedProject.name },
          },
          entityManager,
        );
      }
    });

    return this.findOne(id, accessActor);
  }

  async archive(id: number, accessActor: RequestAccessActor): Promise<Project> {
    await this.projectsRepository.manager.transaction(async (entityManager) => {
      const projectsRepository = entityManager.getRepository(Project);
      const project = await this.findProjectForUpdate(
        id,
        projectsRepository,
        accessActor,
      );
      project.isArchived = true;

      const savedProject = await projectsRepository.save(project);
      await this.memberActivityService.refreshProjectMembers(
        savedProject.id,
        entityManager,
      );
      await this.memberAvailabilityService.refreshProjectMembers(
        savedProject.id,
        entityManager,
      );

      await this.auditService.record(
        accessActor,
        {
          action: 'archive',
          entityType: 'Project',
          entityId: savedProject.id,
          areaId: savedProject.areaId,
          metadata: { name: savedProject.name },
        },
        entityManager,
      );
    });

    return this.findOne(id, accessActor);
  }

  async restore(id: number, accessActor: RequestAccessActor): Promise<Project> {
    if (accessActor.role !== AreaRole.PRESIDENCIA) {
      throw new ForbiddenException('Only Presidencia can restore projects');
    }
    return this.projectsRepository.manager.transaction(
      async (entityManager) => {
        const projectsRepository = entityManager.getRepository(Project);
        const project = await this.findProjectForUpdate(
          id,
          projectsRepository,
          accessActor,
        );
        if (project.isArchived) {
          project.isArchived = false;

          const savedProject = await projectsRepository.save(project);
          await this.memberActivityService.refreshProjectMembers(
            savedProject.id,
            entityManager,
          );
          await this.memberAvailabilityService.refreshProjectMembers(
            savedProject.id,
            entityManager,
          );

          await this.auditService.record(
            accessActor,
            {
              action: 'restore',
              entityType: 'Project',
              entityId: savedProject.id,
              areaId: savedProject.areaId,
              metadata: { name: savedProject.name },
            },
            entityManager,
          );
        }
        return this.findProjectDetails(id, accessActor, entityManager);
      },
    );
  }

  async findPhases(
    projectId: number,
    accessActor: RequestAccessActor,
  ): Promise<ProjectPhase[]> {
    await this.ensureProjectExists(projectId, accessActor);

    const phases = await this.findProjectPhases(projectId);
    const tasks = await this.tasksRepository.find({
      where: this.buildTaskProgressWhere(
        { projectId },
        accessActor?.snapshotAt,
      ),
      select: ['id', 'status', 'phaseId', 'projectId'],
    });
    this.attachPhasesProgress(phases, tasks);
    return phases;
  }

  async createPhase(
    projectId: number,
    createProjectPhaseDto: CreateProjectPhaseDto,
    accessActor: RequestAccessActor,
  ): Promise<ProjectPhase> {
    return this.projectPhasesRepository.manager.transaction(
      async (entityManager) => {
        const projectsRepository = entityManager.getRepository(Project);
        const projectPhasesRepository =
          entityManager.getRepository(ProjectPhase);
        const project = await this.findProjectForUpdate(
          projectId,
          projectsRepository,
          accessActor,
        );
        const nextOrderIndex = await this.getNextPhaseOrderIndex(
          projectId,
          projectPhasesRepository,
        );
        const phase = projectPhasesRepository.create({
          name: createProjectPhaseDto.name,
          description: createProjectPhaseDto.description ?? null,
          orderIndex: nextOrderIndex,
          projectId: project.id,
        });

        const savedPhase = await projectPhasesRepository.save(phase);
        this.attachPhaseProgress(savedPhase, []);
        return savedPhase;
      },
    );
  }

  private async findProjectForUpdate(
    projectId: number,
    projectsRepository: Repository<Project>,
    accessActor: RequestAccessActor,
  ): Promise<Project> {
    const project = await projectsRepository.findOne({
      where: { id: projectId },
      lock: { mode: 'pessimistic_write' },
    });

    if (!project) {
      throw new NotFoundException(`Project with ID ${projectId} not found`);
    }

    this.assertProjectManagementAccess(project, accessActor);

    return project;
  }

  async updatePhase(
    projectId: number,
    phaseId: number,
    updateProjectPhaseDto: UpdateProjectPhaseDto,
    accessActor: RequestAccessActor,
  ): Promise<ProjectPhase> {
    await this.ensureProjectExists(projectId, accessActor, true);
    await this.findPhaseOrThrow(projectId, phaseId);
    const phaseUpdate: Partial<Pick<ProjectPhase, 'name' | 'description'>> = {};

    if (updateProjectPhaseDto.name !== undefined) {
      phaseUpdate.name = updateProjectPhaseDto.name;
    }

    if (updateProjectPhaseDto.description !== undefined) {
      phaseUpdate.description = updateProjectPhaseDto.description;
    }

    if (Object.keys(phaseUpdate).length > 0) {
      await this.projectPhasesRepository.update(
        { id: phaseId, projectId },
        phaseUpdate,
      );
    }

    const phase = await this.findPhaseOrThrow(projectId, phaseId);
    const tasks = await this.tasksRepository.find({
      where: this.buildTaskProgressWhere({ phaseId }, accessActor?.snapshotAt),
      select: ['id', 'status', 'phaseId', 'projectId'],
    });
    this.attachPhaseProgress(phase, tasks);
    return phase;
  }

  async reorderPhases(
    projectId: number,
    reorderProjectPhasesDto: ReorderProjectPhasesDto,
    accessActor: RequestAccessActor,
  ): Promise<ProjectPhase[]> {
    return this.projectPhasesRepository.manager.transaction(
      async (entityManager) => {
        await this.findProjectForUpdate(
          projectId,
          entityManager.getRepository(Project),
          accessActor,
        );
        const projectPhasesRepository =
          entityManager.getRepository(ProjectPhase);
        const phases = await this.findProjectPhases(
          projectId,
          projectPhasesRepository,
        );
        const phaseIds = reorderProjectPhasesDto.phaseIds;
        const uniquePhaseIds = new Set(phaseIds);
        const phasesById = new Map(phases.map((phase) => [phase.id, phase]));

        if (
          phases.length !== phaseIds.length ||
          uniquePhaseIds.size !== phaseIds.length ||
          phaseIds.some((phaseId) => !phasesById.has(phaseId))
        ) {
          throw new BadRequestException(
            'phaseIds must include every project phase exactly once',
          );
        }

        const reorderedPhases = phaseIds.map((phaseId, index) => {
          const phase = phasesById.get(phaseId) as ProjectPhase;
          return {
            id: phase.id,
            orderIndex: index + 1,
          };
        });

        await projectPhasesRepository.save(reorderedPhases);

        const updatedPhases = await this.findProjectPhases(
          projectId,
          projectPhasesRepository,
        );
        const tasks = await entityManager.getRepository(Task).find({
          where: this.buildTaskProgressWhere(
            { projectId },
            accessActor?.snapshotAt,
          ),
          select: ['id', 'status', 'phaseId', 'projectId'],
        });
        this.attachPhasesProgress(updatedPhases, tasks);
        return updatedPhases;
      },
    );
  }

  async deletePhase(
    projectId: number,
    phaseId: number,
    accessActor: RequestAccessActor,
  ): Promise<void> {
    await this.projectPhasesRepository.manager.transaction(
      async (entityManager) => {
        await this.findProjectForUpdate(
          projectId,
          entityManager.getRepository(Project),
          accessActor,
        );
        const projectPhasesRepository =
          entityManager.getRepository(ProjectPhase);
        const phases = await this.findProjectPhases(
          projectId,
          projectPhasesRepository,
        );
        const phase = phases.find(
          (currentPhase) => currentPhase.id === phaseId,
        );

        if (!phase) {
          throw new NotFoundException(
            `Project phase with ID ${phaseId} not found in project ${projectId}`,
          );
        }

        if (phases.length === 1) {
          throw new BadRequestException(
            'Projects must keep at least one phase',
          );
        }

        const remainingPhases = phases
          .filter((currentPhase) => currentPhase.id !== phaseId)
          .map((currentPhase, index) => {
            return {
              id: currentPhase.id,
              orderIndex: index + 1,
            };
          });

        await projectPhasesRepository.remove(phase);
        await projectPhasesRepository.save(remainingPhases);
      },
    );
  }

  async addTeamMember(
    projectId: number,
    addDto: AddProjectMemberDto,
    accessActor: RequestAccessActor,
  ): Promise<ProjectMembership> {
    const membership = await this.projectsRepository.manager.transaction(
      async (entityManager) => {
        const project = await this.findProjectForUpdate(
          projectId,
          entityManager.getRepository(Project),
          accessActor,
        );
        const membersRepository = entityManager.getRepository(Member);
        const projectMembershipsRepository =
          entityManager.getRepository(ProjectMembership);

        await this.memberActivityService.refreshMembers(
          [addDto.memberId],
          entityManager,
        );
        await this.memberAvailabilityService.refreshMembers(
          [addDto.memberId],
          entityManager,
        );

        const member = await membersRepository.findOne({
          where: { id: addDto.memberId },
          relations: ['memberships'],
        });

        if (!member) {
          throw new NotFoundException(
            `Member with ID ${addDto.memberId} not found`,
          );
        }

        if (member.availabilityStatus === MemberAvailabilityStatus.DISABLED) {
          throw new BadRequestException(
            'Disabled members cannot be added to a project team',
          );
        }

        const belongsToArea = member.memberships?.some(
          (membership) => membership.areaId === project.areaId,
        );
        if (!belongsToArea) {
          throw new BadRequestException(
            'A member can only be assigned to a project of their own area',
          );
        }

        const existingMembership = await projectMembershipsRepository.findOne({
          where: { projectId, memberId: addDto.memberId },
        });

        if (existingMembership) {
          throw new ConflictException(
            'Member is already assigned to this project',
          );
        }

        const membership = projectMembershipsRepository.create({
          projectId,
          memberId: addDto.memberId,
          role: addDto.role,
        });

        try {
          const saved = await projectMembershipsRepository.save(membership);
          const populated = (await projectMembershipsRepository.findOne({
            where: { id: saved.id },
            relations: ['member'],
          })) as ProjectMembership;

          if (accessActor) {
            await this.auditService.record(
              accessActor,
              {
                action: 'team_assignment',
                entityType: 'ProjectMembership',
                entityId: populated.id,
                areaId: project.areaId,
                metadata: {
                  projectId: project.id,
                  projectName: project.name,
                  memberId: member.id,
                  memberNames: `${member.firstNames} ${member.lastNames}`,
                  role: populated.role,
                  type: 'add',
                },
              },
              entityManager,
            );
          }

          return populated;
        } catch (error) {
          if (isUniqueViolation(error)) {
            throw new ConflictException(
              'Member is already assigned to this project',
            );
          }
          throw error;
        }
      },
    );

    return membership;
  }

  async updateTeamMemberRole(
    projectId: number,
    memberId: number,
    updateDto: UpdateProjectMemberDto,
    accessActor: RequestAccessActor,
  ): Promise<ProjectMembership> {
    await this.ensureProjectExists(projectId, accessActor, true);
    const membership = await this.projectMembershipsRepository.findOne({
      where: { projectId, memberId },
    });

    if (!membership) {
      throw new NotFoundException(
        `Membership for member ${memberId} in project ${projectId} not found`,
      );
    }

    membership.role = updateDto.role;
    const saved = await this.projectMembershipsRepository.save(membership);

    return this.projectMembershipsRepository.findOne({
      where: { id: saved.id },
      relations: ['member'],
    }) as Promise<ProjectMembership>;
  }

  async removeTeamMember(
    projectId: number,
    memberId: number,
    accessActor: RequestAccessActor,
  ): Promise<void> {
    await this.ensureProjectExists(projectId, accessActor, true);
    const membership = await this.projectMembershipsRepository.findOne({
      where: { projectId, memberId },
    });

    if (!membership) {
      throw new NotFoundException(
        `Membership for member ${memberId} in project ${projectId} not found`,
      );
    }

    const taskAssignment = await this.taskAssigneesRepository.findOne({
      where: { projectMembershipId: membership.id },
      select: ['id'],
    });

    if (taskAssignment) {
      throw new BadRequestException(
        'Reassign member tasks before removing them from the project team',
      );
    }

    const project = await this.projectsRepository.findOne({
      where: { id: projectId },
      select: ['id', 'name', 'areaId'],
    });
    const member = await this.membersRepository.findOne({
      where: { id: memberId },
      select: ['id', 'firstNames', 'lastNames'],
    });

    await this.projectMembershipsRepository.remove(membership);

    if (accessActor && project && member) {
      await this.auditService.record(accessActor, {
        action: 'team_assignment',
        entityType: 'ProjectMembership',
        entityId: membership.id,
        areaId: project.areaId,
        metadata: {
          projectId: project.id,
          projectName: project.name,
          memberId: member.id,
          memberNames: `${member.firstNames} ${member.lastNames}`,
          type: 'remove',
        },
      });
    }
  }

  private validateDateRange(dateRange: {
    startDate?: string | null;
    endDate?: string | null;
  }): void {
    const { startDate, endDate } = dateRange;

    if (!startDate || !endDate) {
      return;
    }

    if (new Date(startDate) > new Date(endDate)) {
      throw new BadRequestException(
        'startDate must be before or equal to endDate',
      );
    }
  }

  private buildTaskProgressWhere(
    where: FindOptionsWhere<Task>,
    snapshotAt?: Date,
  ): FindOptionsWhere<Task> {
    return {
      ...where,
      ...(snapshotAt && {
        createdAt: LessThanOrEqual(snapshotAt),
        updatedAt: LessThanOrEqual(snapshotAt),
      }),
    };
  }

  private buildProjectFilters(
    filterDto: GetProjectsFilterDto,
    accessActor?: RequestAccessActor,
  ): FindOptionsWhere<Project> {
    const where: FindOptionsWhere<Project> = {
      isArchived: filterDto.archived ?? false,
      ...(accessActor?.snapshotAt && {
        createdAt: LessThanOrEqual(accessActor.snapshotAt),
        updatedAt: LessThanOrEqual(accessActor.snapshotAt),
      }),
    };

    if (filterDto.status) {
      where.status = filterDto.status;
    }
    if (filterDto.areaId !== undefined) {
      where.areaId = filterDto.areaId;
    }
    if (filterDto.search) {
      where.name = Raw(
        (column) => `${normalizedSql(column)} LIKE :projectSearch`,
        { projectSearch: `%${normalizeText(filterDto.search)}%` },
      );
    }
    if (filterDto.dateFrom) {
      where.endDate = MoreThanOrEqual(filterDto.dateFrom);
    }
    if (filterDto.dateTo) {
      where.startDate = LessThanOrEqual(filterDto.dateTo);
    }
    if (filterDto.labels?.length) {
      where.labels = {
        normalizedName: In(
          filterDto.labels.map((label) => this.normalizeLabel(label)),
        ),
      };
    }

    if (accessActor?.role === AreaRole.DIRECTIVA_DE_AREA) {
      where.areaId = parseAreaId(accessActor.areaId);
    }
    if (accessActor?.role === AreaRole.MIEMBRO) {
      const projectIds = (accessActor.projectIds ?? [])
        .map(Number)
        .filter((id) => Number.isInteger(id) && id > 0);
      where.id = In(projectIds.length > 0 ? projectIds : [-1]);
    }

    return where;
  }

  private async resolveLabels(
    labelNames: string[],
    projectLabelsRepository: Repository<ProjectLabel> = this
      .projectLabelsRepository,
  ): Promise<ProjectLabel[]> {
    const labelsByNormalizedName = new Map<string, string>();

    labelNames.forEach((name) => {
      const trimmedName = cleanText(name);
      labelsByNormalizedName.set(normalizeText(trimmedName), trimmedName);
    });

    const normalizedNames = [...labelsByNormalizedName.keys()];

    if (normalizedNames.length === 0) {
      return [];
    }

    const labelCandidates = normalizedNames.map((normalizedName) =>
      projectLabelsRepository.create({
        name: labelsByNormalizedName.get(normalizedName),
        normalizedName,
      }),
    );

    await projectLabelsRepository.upsert(labelCandidates, {
      conflictPaths: ['normalizedName'],
      skipUpdateIfNoValuesChanged: true,
    });

    const labels = await projectLabelsRepository.find({
      where: { normalizedName: In(normalizedNames) },
    });
    const labelsByName = new Map(
      labels.map((label) => [label.normalizedName, label]),
    );

    return normalizedNames.map(
      (normalizedName) => labelsByName.get(normalizedName) as ProjectLabel,
    );
  }

  private async replaceLinks(
    project: Project,
    links: CreateProjectLinkDto[],
    projectLinksRepository: Repository<ProjectLink> = this
      .projectLinksRepository,
    removeExisting = false,
  ): Promise<ProjectLink[]> {
    if (removeExisting) {
      await projectLinksRepository.delete({ projectId: project.id });
    }

    if (links.length === 0) {
      return [];
    }

    const projectLinks = links.map((link) =>
      projectLinksRepository.create({
        name: link.name,
        url: link.url,
        projectId: project.id,
      }),
    );

    return projectLinksRepository.save(projectLinks);
  }

  private normalizeLabel(label: string): string {
    return normalizeText(label);
  }

  private createDefaultPhases(
    project: Project,
    projectPhasesRepository: Repository<ProjectPhase>,
  ): Promise<ProjectPhase[]> {
    const phases = DEFAULT_PROJECT_PHASES.map((name, index) =>
      projectPhasesRepository.create({
        name,
        description: null,
        orderIndex: index + 1,
        projectId: project.id,
      }),
    );

    return projectPhasesRepository.save(phases);
  }

  private async ensureProjectExists(
    projectId: number,
    accessActor: RequestAccessActor,
    requireManagement = false,
  ): Promise<Project> {
    const project = await this.projectsRepository.findOne({
      where: { id: projectId },
    });

    if (!project) {
      throw new NotFoundException(`Project with ID ${projectId} not found`);
    }

    if (requireManagement) {
      this.assertProjectManagementAccess(project, accessActor);
    } else {
      this.assertProjectReadAccess(project, accessActor);
    }

    return project;
  }

  private assertProjectReadAccess(
    project: Project,
    accessActor: RequestAccessActor,
  ): void {
    if (accessActor.role === AreaRole.MIEMBRO) {
      if (!accessActor.projectIds?.includes(String(project.id))) {
        throw new ForbiddenException(
          'Project access is limited to assigned projects',
        );
      }

      return;
    }

    this.assertProjectManagementAccess(project, accessActor);
  }

  private assertProjectManagementAccess(
    project: Project,
    accessActor: RequestAccessActor,
  ): void {
    this.assertAreaManagementAccess(project.areaId, accessActor);
  }

  private assertAreaManagementAccess(
    areaId: number,
    accessActor: RequestAccessActor,
  ): void {
    if (accessActor.role === AreaRole.PRESIDENCIA) {
      return;
    }

    if (
      accessActor.role === AreaRole.DIRECTIVA_DE_AREA &&
      parseAreaId(accessActor.areaId) === areaId
    ) {
      return;
    }

    throw new ForbiddenException(
      'Project management is limited to your own area',
    );
  }

  private async assertTeamBelongsToArea(
    projectId: number,
    newAreaId: number,
    projectMembershipsRepository: Repository<ProjectMembership> = this
      .projectMembershipsRepository,
  ): Promise<void> {
    const memberships = await projectMembershipsRepository.find({
      where: { projectId },
      relations: ['member', 'member.memberships'],
    });

    const invalidMember = memberships.find(
      (membership) =>
        !membership.member.memberships?.some(
          (areaMembership) => areaMembership.areaId === newAreaId,
        ),
    );

    if (invalidMember) {
      throw new BadRequestException(
        `Cannot move project to area ${newAreaId}: member ${invalidMember.memberId} does not belong to that area. Remove conflicting team members before changing the area.`,
      );
    }
  }

  private async findPhaseOrThrow(
    projectId: number,
    phaseId: number,
  ): Promise<ProjectPhase> {
    const phase = await this.projectPhasesRepository.findOne({
      where: { id: phaseId, projectId },
    });

    if (!phase) {
      throw new NotFoundException(
        `Project phase with ID ${phaseId} not found in project ${projectId}`,
      );
    }

    return phase;
  }

  private findProjectPhases(
    projectId: number,
    projectPhasesRepository: Repository<ProjectPhase> = this
      .projectPhasesRepository,
  ): Promise<ProjectPhase[]> {
    return projectPhasesRepository.find({
      where: { projectId },
      order: { orderIndex: 'ASC' },
    });
  }

  private async getNextPhaseOrderIndex(
    projectId: number,
    projectPhasesRepository: Repository<ProjectPhase> = this
      .projectPhasesRepository,
  ): Promise<number> {
    const lastPhase = await projectPhasesRepository.findOne({
      where: { projectId },
      order: { orderIndex: 'DESC' },
    });

    return (lastPhase?.orderIndex ?? 0) + 1;
  }

  private sortMembershipsByActivity(project: Project): void {
    project.memberships?.sort((a, b) => {
      const aInactive =
        a.member?.activityStatus === MemberActivityStatus.INACTIVE;
      const bInactive =
        b.member?.activityStatus === MemberActivityStatus.INACTIVE;
      if (aInactive && !bInactive) return 1;
      if (!aInactive && bInactive) return -1;
      return 0;
    });
  }

  private limitProjectTeamMemberFields(
    project: Project,
    accessActor: RequestAccessActor,
  ): void {
    project.memberships?.forEach((membership) => {
      if (!membership.member) {
        return;
      }

      const { id, firstNames, lastNames, availabilityStatus } =
        membership.member;

      const isEligible =
        availabilityStatus !== MemberAvailabilityStatus.DISABLED;

      membership.member = {
        id,
        firstNames,
        lastNames,
        ...(canViewInternalMemberFields(accessActor.role)
          ? { availabilityStatus }
          : {}),
        isEligible,
      } as unknown as Member;
    });
  }

  private attachPhaseProgress(
    phase: ProjectPhase,
    phaseTasks: Array<{ status: TaskStatus }>,
  ): ProjectPhase {
    const metrics = calculateTaskProgress(phaseTasks);
    phase.totalTasks = metrics.totalTasks;
    phase.completedTasks = metrics.completedTasks;
    phase.progress = metrics.progress;
    phase.progressPercentage = metrics.progressPercentage;
    phase.isCompleted = metrics.isCompleted;
    phase.isComplete = metrics.isComplete;
    phase.hasTasks = metrics.hasTasks;
    return phase;
  }

  private attachPhasesProgress(
    phases: ProjectPhase[],
    tasks: Task[],
  ): ProjectPhase[] {
    for (const phase of phases) {
      const phaseTasks = tasks.filter((task) => task.phaseId === phase.id);
      this.attachPhaseProgress(phase, phaseTasks);
    }
    return phases;
  }

  private attachProjectProgress(project: Project, tasks: Task[]): Project {
    const metrics = calculateTaskProgress(tasks);
    project.totalTasks = metrics.totalTasks;
    project.completedTasks = metrics.completedTasks;
    project.progress = metrics.progress;
    project.progressPercentage = metrics.progressPercentage;
    project.isCompleted = metrics.isCompleted;
    project.isComplete = metrics.isComplete;
    project.hasTasks = metrics.hasTasks;

    if (project.phases && Array.isArray(project.phases)) {
      this.attachPhasesProgress(project.phases, tasks);
    }

    return project;
  }
}

export interface TaskProgressMetrics {
  totalTasks: number;
  completedTasks: number;
  progress: number;
  progressPercentage: number;
  isCompleted: boolean;
  isComplete: boolean;
  hasTasks: boolean;
}

export function calculateTaskProgress(
  tasks: Array<{ status: TaskStatus }>,
): TaskProgressMetrics {
  const totalTasks = tasks.length;
  const completedTasks = tasks.filter(
    (task) => task.status === TaskStatus.DONE,
  ).length;
  const progress =
    totalTasks === 0 ? 0 : Math.round((completedTasks / totalTasks) * 100);
  const isCompleted = totalTasks > 0 && completedTasks === totalTasks;
  const hasTasks = totalTasks > 0;

  return {
    totalTasks,
    completedTasks,
    progress,
    progressPercentage: progress,
    isCompleted,
    isComplete: isCompleted,
    hasTasks,
  };
}
