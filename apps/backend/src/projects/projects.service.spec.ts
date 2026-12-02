/* eslint-disable @typescript-eslint/unbound-method */
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import {
  FindOperator,
  FindOptionsWhere,
  In,
  LessThanOrEqual,
  MoreThanOrEqual,
  ObjectLiteral,
  Repository,
} from 'typeorm';
import { AreaService } from '../area/area.service';
import { Area } from '../area/entities/area.entity';
import { AreaRole } from '../common/enums/area-role.enum';
import { ProjectRole } from '../common/enums/project-role.enum';
import { RequestAccessActor } from '../common/interfaces/request-access-actor.interface';
import { AreaMembership } from '../area-memberships/entities/area-membership.entity';
import { Member } from '../members/member.entity';
import { MemberActivityService } from '../members/member-activity.service';
import { MemberActivityStatus } from '../members/enums/member-activity-status.enum';
import { MemberAvailabilityStatus } from '../members/enums/member-availability-status.enum';
import { MemberAvailabilityService } from '../members/member-availability.service';
import { DEFAULT_PROJECT_PHASES } from './constants/default-project-phases.constant';
import { CreateProjectDto } from './dto/create-project.dto';
import { ProjectLabel } from './entities/project-label.entity';
import { ProjectLink } from './entities/project-link.entity';
import { ProjectMembership } from './entities/project-membership.entity';
import { ProjectPhase } from './entities/project-phase.entity';
import { Project } from './entities/project.entity';
import { ProjectStatus } from './enums/project-status.enum';
import { calculateTaskProgress, ProjectsService } from './projects.service';
import { TaskAssignee } from '../tasks/entities/task-assignee.entity';
import { Task } from '../tasks/entities/task.entity';
import { TaskStatus } from '../tasks/enums/task-status.enum';
import { AuditService } from '../audit/audit.service';

type RepositoryMethodMocks<T extends ObjectLiteral> = Partial<
  Record<Exclude<keyof Repository<T>, 'manager'>, jest.Mock>
>;

type ProjectRepositoryMock = RepositoryMethodMocks<Project> & {
  manager: {
    transaction: jest.Mock;
  };
};
type ProjectPhaseRepositoryMock = RepositoryMethodMocks<ProjectPhase> & {
  manager: {
    transaction: jest.Mock;
  };
};
type ProjectLabelRepositoryMock = RepositoryMethodMocks<ProjectLabel>;
type ProjectLinkRepositoryMock = RepositoryMethodMocks<ProjectLink>;
type ProjectMembershipRepositoryMock = RepositoryMethodMocks<ProjectMembership>;
type MemberRepositoryMock = RepositoryMethodMocks<Member>;
type TaskAssigneeRepositoryMock = RepositoryMethodMocks<TaskAssignee>;
type TaskRepositoryMock = RepositoryMethodMocks<Task>;

const createArea = (overrides: Partial<Area> = {}): Area => ({
  id: 1,
  name: 'Tecnologia',
  description: null,
  isArchived: false,
  memberships: [],
  createdAt: new Date(),
  updatedAt: new Date(),
  ...overrides,
});

const createProjectPhase = (
  overrides: Partial<ProjectPhase> = {},
): ProjectPhase => ({
  id: 1,
  name: 'Planificación',
  description: null,
  orderIndex: 1,
  projectId: 1,
  project: {} as Project,
  totalTasks: 0,
  completedTasks: 0,
  progress: 0,
  progressPercentage: 0,
  isCompleted: false,
  isComplete: false,
  hasTasks: false,
  createdAt: new Date(),
  updatedAt: new Date(),
  ...overrides,
});

const createProjectLabel = (
  overrides: Partial<ProjectLabel> = {},
): ProjectLabel => ({
  id: 1,
  name: 'Backend',
  normalizedName: 'backend',
  projects: [],
  createdAt: new Date(),
  ...overrides,
});

const createProjectLink = (
  overrides: Partial<ProjectLink> = {},
): ProjectLink => ({
  id: 1,
  name: 'Repository',
  url: 'https://github.com/ccUnicode/UNICORE',
  projectId: 1,
  project: {} as Project,
  createdAt: new Date(),
  updatedAt: new Date(),
  ...overrides,
});

const createProject = (overrides: Partial<Project> = {}): Project => {
  const area = overrides.area ?? createArea();

  return {
    id: 1,
    name: 'Portal de miembros',
    description: 'Proyecto base',
    startDate: '2026-06-01',
    endDate: '2026-07-01',
    areaId: area.id,
    area,
    status: ProjectStatus.PLANNED,
    isArchived: false,
    phases: [],
    labels: [],
    links: [],
    memberships: [],
    totalTasks: 0,
    completedTasks: 0,
    progress: 0,
    progressPercentage: 0,
    isCompleted: false,
    isComplete: false,
    hasTasks: false,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
};

const createAreaMembership = (
  overrides: Partial<AreaMembership> = {},
): AreaMembership => ({
  id: 1,
  role: AreaRole.MIEMBRO,
  memberId: 1,
  member: {} as Member,
  areaId: 1,
  area: {} as Area,
  createdAt: new Date(),
  updatedAt: new Date(),
  ...overrides,
});

const createMember = (overrides: Partial<Member> = {}): Member => {
  const member = {
    id: 1,
    institution: 'UNI',
    studentCode: null,
    firstNames: 'Juan',
    lastNames: 'Pérez',
    major: 'Ingeniería de Sistemas',
    birthDate: '2000-01-01',
    activityStatus: MemberActivityStatus.ACTIVE,
    availabilityStatus: MemberAvailabilityStatus.AVAILABLE,
    skills: [],
    memberships: [createAreaMembership()],
    projectMemberships: [],
    createdAt: new Date(),
    updatedAt: new Date(),
    get role(): AreaRole {
      return AreaRole.MIEMBRO;
    },
    get areaId(): number | null {
      return 1;
    },
    ...overrides,
  } as unknown as Member;
  return member;
};

const createProjectMembership = (
  overrides: Partial<ProjectMembership> = {},
): ProjectMembership => ({
  id: 1,
  role: ProjectRole.MEMBER,
  memberId: 1,
  member: createMember(),
  projectId: 1,
  project: {} as Project,
  createdAt: new Date(),
  updatedAt: new Date(),
  ...overrides,
});

const presidencyActor: RequestAccessActor = {
  role: AreaRole.PRESIDENCIA,
};
const areaLeaderActor: RequestAccessActor = {
  role: AreaRole.DIRECTIVA_DE_AREA,
  areaId: '1',
};
const memberActor: RequestAccessActor = {
  role: AreaRole.MIEMBRO,
  projectIds: ['1'],
};

describe('ProjectsService', () => {
  let service: ProjectsService;
  let projectsRepository: ProjectRepositoryMock;
  let projectPhasesRepository: ProjectPhaseRepositoryMock;
  let projectLabelsRepository: ProjectLabelRepositoryMock;
  let projectLinksRepository: ProjectLinkRepositoryMock;
  let projectMembershipsRepository: ProjectMembershipRepositoryMock;
  let membersRepository: MemberRepositoryMock;
  let taskAssigneesRepository: TaskAssigneeRepositoryMock;
  let tasksRepository: TaskRepositoryMock;
  let transactionManager: unknown;
  let auditService: jest.Mocked<AuditService>;
  let memberAvailabilityService: jest.Mocked<MemberAvailabilityService>;
  let memberActivityService: jest.Mocked<MemberActivityService>;

  const mockAreaService = {
    findOne: jest.fn(),
  };

  const createProjectDto: CreateProjectDto = {
    name: 'Portal de miembros',
    description: 'Proyecto base',
    startDate: '2026-06-01',
    endDate: '2026-07-01',
    areaId: 1,
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    projectsRepository = {
      create: jest.fn(),
      save: jest.fn(),
      findAndCount: jest.fn(),
      findOne: jest.fn(),
      manager: {
        transaction: jest.fn(),
      },
    };
    projectPhasesRepository = {
      create: jest.fn((phase: Partial<ProjectPhase>) =>
        createProjectPhase(phase),
      ),
      save: jest.fn(),
      update: jest.fn(),
      find: jest.fn(),
      findOne: jest.fn(),
      remove: jest.fn(),
      manager: {
        transaction: jest.fn(),
      },
    };
    projectLabelsRepository = {
      create: jest.fn((label: Partial<ProjectLabel>) =>
        createProjectLabel(label),
      ),
      find: jest.fn(),
      save: jest.fn(),
      upsert: jest.fn(),
    };
    projectLinksRepository = {
      create: jest.fn((link: Partial<ProjectLink>) => createProjectLink(link)),
      save: jest.fn(),
      delete: jest.fn(),
    };
    projectMembershipsRepository = {
      create: jest.fn(),
      save: jest.fn(),
      find: jest.fn(),
      findOne: jest.fn(),
      remove: jest.fn(),
    };
    membersRepository = {
      findOne: jest.fn(),
    };
    taskAssigneesRepository = {
      findOne: jest.fn(),
    };
    tasksRepository = {
      find: jest.fn().mockResolvedValue([]),
    };
    const getRepository = jest.fn(
      (
        entity:
          | typeof Project
          | typeof ProjectPhase
          | typeof ProjectLabel
          | typeof ProjectLink
          | typeof ProjectMembership
          | typeof Member
          | typeof TaskAssignee
          | typeof Task,
      ) => {
        if (entity === Project) return projectsRepository;
        if (entity === ProjectPhase) return projectPhasesRepository;
        if (entity === ProjectLabel) return projectLabelsRepository;
        if (entity === ProjectMembership) return projectMembershipsRepository;
        if (entity === Member) return membersRepository;
        if (entity === TaskAssignee) return taskAssigneesRepository;
        if (entity === Task) return tasksRepository;
        return projectLinksRepository;
      },
    );
    const transaction = jest.fn(
      async (
        callback: (entityManager: {
          getRepository: typeof getRepository;
        }) => Promise<unknown>,
      ) => {
        const manager = { getRepository };
        transactionManager = manager;
        return callback(manager);
      },
    );
    projectsRepository.manager.transaction = transaction;
    projectPhasesRepository.manager.transaction = transaction;

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ProjectsService,
        {
          provide: MemberAvailabilityService,
          useValue: {
            refreshProjectMembers: jest.fn().mockResolvedValue(undefined),
            refreshMembers: jest.fn().mockResolvedValue(undefined),
          },
        },
        {
          provide: getRepositoryToken(Project),
          useValue: projectsRepository,
        },
        {
          provide: getRepositoryToken(ProjectPhase),
          useValue: projectPhasesRepository,
        },
        {
          provide: getRepositoryToken(ProjectLabel),
          useValue: projectLabelsRepository,
        },
        {
          provide: getRepositoryToken(ProjectLink),
          useValue: projectLinksRepository,
        },
        {
          provide: getRepositoryToken(ProjectMembership),
          useValue: projectMembershipsRepository,
        },
        {
          provide: getRepositoryToken(Member),
          useValue: membersRepository,
        },
        {
          provide: getRepositoryToken(TaskAssignee),
          useValue: taskAssigneesRepository,
        },
        {
          provide: getRepositoryToken(Task),
          useValue: tasksRepository,
        },
        {
          provide: AreaService,
          useValue: mockAreaService,
        },
        {
          provide: AuditService,
          useValue: {
            record: jest.fn(),
            findAll: jest.fn(),
          },
        },
        {
          provide: MemberActivityService,
          useValue: {
            refreshMembers: jest.fn(),
            refreshProjectMembers: jest.fn(),
          },
        },
      ],
    }).compile();

    service = module.get<ProjectsService>(ProjectsService);
    auditService = module.get(AuditService);
    memberAvailabilityService = module.get(MemberAvailabilityService);
    memberActivityService = module.get(MemberActivityService);
  });

  it('returns only the authenticated member’s participation across areas', async () => {
    const inManagedArea = createProject({ id: 10, areaId: 1 });
    const inOtherArea = createProject({
      id: 20,
      areaId: 2,
      area: createArea({ id: 2, name: 'Investigación' }),
    });
    projectMembershipsRepository.find?.mockResolvedValue([
      { project: inManagedArea, role: ProjectRole.REPRESENTATIVE },
      { project: inOtherArea, role: ProjectRole.MEMBER },
    ]);

    await expect(
      service.findMine({ id: 4, role: AreaRole.DIRECTIVA_DE_AREA } as Member),
    ).resolves.toEqual([
      {
        id: 10,
        name: inManagedArea.name,
        areaId: 1,
        areaName: inManagedArea.area.name,
        status: inManagedArea.status,
        isArchived: false,
        role: ProjectRole.REPRESENTATIVE,
      },
      {
        id: 20,
        name: inOtherArea.name,
        areaId: 2,
        areaName: 'Investigación',
        status: inOtherArea.status,
        isArchived: false,
        role: ProjectRole.MEMBER,
      },
    ]);
    expect(projectMembershipsRepository.find).toHaveBeenCalledWith(
      expect.objectContaining({ where: { memberId: 4 } }),
    );
  });

  it('restricts read-only participation to the frozen snapshot', async () => {
    const snapshotAt = new Date('2026-11-01T00:00:00Z');
    projectMembershipsRepository.find?.mockResolvedValue([]);

    await service.findMine(
      { id: 4, disabledAccessSnapshot: { projectIds: [10] } } as Member,
      snapshotAt,
    );

    const cutoff = expect.objectContaining({
      type: 'raw',
      objectLiteralParameters: { profileSnapshotAt: snapshotAt.toISOString() },
    }) as unknown as FindOperator<Date>;
    expect(projectMembershipsRepository.find).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          memberId: 4,
          createdAt: cutoff,
          updatedAt: cutoff,
          project: {
            id: In([10]),
            createdAt: cutoff,
            updatedAt: cutoff,
          },
        },
      }),
    );
  });

  it('creates a project with default phases when the area exists', async () => {
    const area = createArea();
    const project = createProject({ area });
    const phases = DEFAULT_PROJECT_PHASES.map((name, index) =>
      createProjectPhase({ id: index + 1, name, orderIndex: index + 1 }),
    );

    mockAreaService.findOne.mockResolvedValue(area);
    projectsRepository.create?.mockReturnValue(project);
    projectsRepository.save?.mockResolvedValue(project);
    projectPhasesRepository.save?.mockResolvedValue(phases);

    await expect(
      service.create(createProjectDto, presidencyActor),
    ).resolves.toEqual({
      ...project,
      phases,
    });
    expect(auditService.record).toHaveBeenCalledWith(
      presidencyActor,
      expect.objectContaining({
        action: 'create',
        entityType: 'Project',
        entityId: project.id,
      }),
      expect.anything(),
    );
    expect(mockAreaService.findOne).toHaveBeenCalledWith(1);
    expect(projectsRepository.create).toHaveBeenCalledWith({
      name: createProjectDto.name,
      description: createProjectDto.description,
      startDate: createProjectDto.startDate,
      endDate: createProjectDto.endDate,
      areaId: area.id,
      area,
      status: ProjectStatus.PLANNED,
      isArchived: false,
      labels: [],
    });
    expect(projectPhasesRepository.create).toHaveBeenCalledTimes(
      DEFAULT_PROJECT_PHASES.length,
    );
    DEFAULT_PROJECT_PHASES.forEach((name, index) => {
      expect(projectPhasesRepository.create).toHaveBeenCalledWith({
        name,
        description: null,
        orderIndex: index + 1,
        projectId: project.id,
      });
    });
    expect(projectsRepository.save).toHaveBeenCalledWith(project);
    expect(projectsRepository.manager.transaction).toHaveBeenCalledTimes(1);
    expect(projectPhasesRepository.save).toHaveBeenCalledWith([
      expect.objectContaining({
        name: 'Planificación',
        description: null,
        orderIndex: 1,
        projectId: project.id,
      }),
      expect.objectContaining({
        name: 'Ejecución',
        description: null,
        orderIndex: 2,
        projectId: project.id,
      }),
      expect.objectContaining({
        name: 'Revisión',
        description: null,
        orderIndex: 3,
        projectId: project.id,
      }),
      expect.objectContaining({
        name: 'Lanzamiento',
        description: null,
        orderIndex: 4,
        projectId: project.id,
      }),
    ]);
  });

  it('stores nullable optional fields when they are omitted', async () => {
    const area = createArea();
    const project = createProject({
      description: null,
      startDate: null,
      endDate: null,
      area,
    });
    const phases = [createProjectPhase()];

    mockAreaService.findOne.mockResolvedValue(area);
    projectsRepository.create?.mockReturnValue(project);
    projectsRepository.save?.mockResolvedValue(project);
    projectPhasesRepository.save?.mockResolvedValue(phases);

    await expect(
      service.create(
        {
          name: 'Proyecto sin fechas',
          areaId: 1,
        },
        presidencyActor,
      ),
    ).resolves.toEqual({
      ...project,
      phases,
    });
    expect(projectsRepository.create).toHaveBeenCalledWith({
      name: 'Proyecto sin fechas',
      description: null,
      startDate: null,
      endDate: null,
      areaId: area.id,
      area,
      status: ProjectStatus.PLANNED,
      isArchived: false,
      labels: [],
    });
  });

  it('creates projects with reusable labels and external links', async () => {
    const area = createArea();
    const backendLabel = createProjectLabel();
    const priorityLabel = createProjectLabel({
      id: 2,
      name: 'Priority',
      normalizedName: 'priority',
    });
    const project = createProject({
      area,
      labels: [backendLabel, priorityLabel],
    });
    const link = createProjectLink({ projectId: project.id });

    mockAreaService.findOne.mockResolvedValue(area);
    projectLabelsRepository.find?.mockResolvedValue([
      backendLabel,
      priorityLabel,
    ]);
    projectLabelsRepository.upsert?.mockResolvedValue(undefined);
    projectsRepository.create?.mockReturnValue(project);
    projectsRepository.save?.mockResolvedValue(project);
    projectPhasesRepository.save?.mockResolvedValue([]);
    projectLinksRepository.save?.mockResolvedValue([link]);

    await expect(
      service.create(
        {
          ...createProjectDto,
          labels: ['Backend', 'Priority'],
          links: [
            {
              name: 'Repository',
              url: 'https://github.com/ccUnicode/UNICORE',
            },
          ],
        },
        presidencyActor,
      ),
    ).resolves.toEqual({
      ...project,
      phases: [],
      links: [link],
    });
    expect(projectLabelsRepository.find).toHaveBeenCalledWith({
      where: { normalizedName: In(['backend', 'priority']) },
    });
    expect(projectLabelsRepository.upsert).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          name: 'Backend',
          normalizedName: 'backend',
        }),
        expect.objectContaining({
          name: 'Priority',
          normalizedName: 'priority',
        }),
      ],
      {
        conflictPaths: ['normalizedName'],
        skipUpdateIfNoValuesChanged: true,
      },
    );
    expect(projectLinksRepository.create).toHaveBeenCalledWith({
      name: 'Repository',
      url: 'https://github.com/ccUnicode/UNICORE',
      projectId: project.id,
    });
  });

  it('propagates NotFoundException when the area does not exist', async () => {
    mockAreaService.findOne.mockRejectedValue(
      new NotFoundException('Area with ID "99" not found'),
    );

    await expect(
      service.create(
        {
          ...createProjectDto,
          areaId: 99,
        },
        presidencyActor,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(projectsRepository.create).not.toHaveBeenCalled();
    expect(projectsRepository.save).not.toHaveBeenCalled();
    expect(projectPhasesRepository.save).not.toHaveBeenCalled();
  });

  it('rejects projects with an end date before the start date', async () => {
    await expect(
      service.create(
        {
          ...createProjectDto,
          startDate: '2026-07-01',
          endDate: '2026-06-01',
        },
        presidencyActor,
      ),
    ).rejects.toThrow(
      new BadRequestException('startDate must be before or equal to endDate'),
    );
    expect(mockAreaService.findOne).not.toHaveBeenCalled();
  });

  it('rejects project creation outside an area leader own area', async () => {
    await expect(
      service.create(
        {
          ...createProjectDto,
          areaId: 2,
        },
        areaLeaderActor,
      ),
    ).rejects.toThrow(
      new ForbiddenException('Project management is limited to your own area'),
    );
    expect(mockAreaService.findOne).not.toHaveBeenCalled();
  });

  it('lists projects with pagination metadata', async () => {
    const projects = [createProject({ id: 1 }), createProject({ id: 2 })];

    projectsRepository.findAndCount?.mockResolvedValue([projects, 12]);

    await expect(service.findAll({ page: 2, limit: 5 })).resolves.toEqual({
      data: projects,
      meta: {
        total: 12,
        page: 2,
        limit: 5,
        lastPage: 3,
      },
    });
    expect(projectsRepository.findAndCount).toHaveBeenCalledWith({
      where: { isArchived: false },
      relations: ['area', 'labels', 'links', 'memberships', 'phases'],
      order: { createdAt: 'DESC', phases: { orderIndex: 'ASC' } },
      skip: 5,
      take: 5,
    });
  });

  it('uses default pagination values', async () => {
    projectsRepository.findAndCount?.mockResolvedValue([[], 0]);

    await expect(service.findAll()).resolves.toEqual({
      data: [],
      meta: {
        total: 0,
        page: 1,
        limit: 10,
        lastPage: 0,
      },
    });
    expect(projectsRepository.findAndCount).toHaveBeenCalledWith({
      where: { isArchived: false },
      relations: ['area', 'labels', 'links', 'memberships', 'phases'],
      order: { createdAt: 'DESC', phases: { orderIndex: 'ASC' } },
      skip: 0,
      take: 10,
    });
  });

  it('combines project metadata filters and includes archived projects explicitly', async () => {
    projectsRepository.findAndCount?.mockResolvedValue([[], 0]);

    await service.findAll({
      status: ProjectStatus.ACTIVE,
      areaId: 4,
      dateFrom: '2026-06-01',
      dateTo: '2026-06-30',
      labels: ['Backend'],
      search: 'portal',
      archived: true,
    });

    expect(projectsRepository.findAndCount).toHaveBeenCalledWith({
      where: {
        isArchived: true,
        status: ProjectStatus.ACTIVE,
        areaId: 4,
        name: expect.objectContaining({
          _type: 'raw',
          _objectLiteralParameters: { projectSearch: '%portal%' },
        }) as FindOperator<string>,
        startDate: LessThanOrEqual('2026-06-30'),
        endDate: MoreThanOrEqual('2026-06-01'),
        labels: { normalizedName: In(['backend']) },
      },
      relations: ['area', 'labels', 'links', 'memberships', 'phases'],
      order: { createdAt: 'DESC', phases: { orderIndex: 'ASC' } },
      skip: 0,
      take: 10,
    });
  });

  it('limits area leaders to projects in their own area', async () => {
    projectsRepository.findAndCount?.mockResolvedValue([[], 0]);

    await service.findAll(
      { areaId: 99 },
      { role: AreaRole.DIRECTIVA_DE_AREA, areaId: '3' },
    );

    expect(projectsRepository.findAndCount).toHaveBeenCalledWith({
      where: { isArchived: false, areaId: 3 },
      relations: ['area', 'labels', 'links', 'memberships', 'phases'],
      order: { createdAt: 'DESC', phases: { orderIndex: 'ASC' } },
      skip: 0,
      take: 10,
    });
  });

  it('limits members to their assigned project ids', async () => {
    projectsRepository.findAndCount?.mockResolvedValue([[], 0]);

    await service.findAll(
      {},
      { role: AreaRole.MIEMBRO, projectIds: ['2', '7'] },
    );

    expect(projectsRepository.findAndCount).toHaveBeenCalledWith({
      where: { isArchived: false, id: In([2, 7]) },
      relations: ['area', 'labels', 'links', 'memberships', 'phases'],
      order: { createdAt: 'DESC', phases: { orderIndex: 'ASC' } },
      skip: 0,
      take: 10,
    });
  });

  it('rejects inverted project date filters', async () => {
    await expect(
      service.findAll({ dateFrom: '2026-07-01', dateTo: '2026-06-01' }),
    ).rejects.toThrow(
      new BadRequestException('startDate must be before or equal to endDate'),
    );
    expect(projectsRepository.findAndCount).not.toHaveBeenCalled();
  });

  it('returns project detail with phases ordered by order index', async () => {
    const membership = createProjectMembership();
    const project = createProject({
      phases: [
        createProjectPhase({ id: 1, orderIndex: 1 }),
        createProjectPhase({ id: 2, name: 'Execution', orderIndex: 2 }),
      ],
      memberships: [membership],
    });

    projectsRepository.findOne?.mockResolvedValue(project);

    const result = await service.findOne(1, presidencyActor);

    expect(result).toEqual(
      expect.objectContaining({
        name: project.name,
        areaId: project.areaId,
        startDate: project.startDate,
        endDate: project.endDate,
        status: project.status,
        isArchived: project.isArchived,
      }),
    );
    expect(result.memberships[0].member).toEqual({
      id: membership.member.id,
      firstNames: membership.member.firstNames,
      lastNames: membership.member.lastNames,
      availabilityStatus: MemberAvailabilityStatus.AVAILABLE,
      isEligible: true,
    });
    expect(result.memberships[0].member).not.toHaveProperty('activityStatus');
    expect(projectsRepository.findOne).toHaveBeenCalledWith({
      where: { id: 1 },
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
  });

  it.each([
    MemberAvailabilityStatus.AVAILABLE,
    MemberAvailabilityStatus.NOT_AVAILABLE,
    MemberAvailabilityStatus.DISABLED,
  ])(
    'hides availability from project members while retaining eligibility for %s',
    async (availabilityStatus) => {
      const membership = createProjectMembership({
        member: createMember({ availabilityStatus }),
      });
      projectsRepository.findOne?.mockResolvedValue(
        createProject({ memberships: [membership] }),
      );

      const result = await service.findOne(1, {
        ...memberActor,
        projectIds: ['1'],
      });

      expect(result.memberships[0].member).not.toHaveProperty(
        'availabilityStatus',
      );
      expect(
        (result.memberships[0].member as unknown as { isEligible: boolean })
          .isEligible,
      ).toBe(availabilityStatus !== MemberAvailabilityStatus.DISABLED);
    },
  );

  it.each([presidencyActor, areaLeaderActor])(
    'retains availability for internal-field viewers with role $role',
    async (actor) => {
      projectsRepository.findOne?.mockResolvedValue(
        createProject({ memberships: [createProjectMembership()] }),
      );

      const result = await service.findOne(1, actor);

      expect(result.memberships[0].member.availabilityStatus).toBe(
        MemberAvailabilityStatus.AVAILABLE,
      );
    },
  );

  it('rejects project detail when the project does not exist', async () => {
    projectsRepository.findOne?.mockResolvedValue(null);

    await expect(service.findOne(99, presidencyActor)).rejects.toThrow(
      new NotFoundException('Project with ID 99 not found'),
    );
  });

  it('rejects project detail outside an area leader own area', async () => {
    projectsRepository.findOne?.mockResolvedValue(
      createProject({ areaId: 2, area: createArea({ id: 2 }) }),
    );

    await expect(service.findOne(1, areaLeaderActor)).rejects.toThrow(
      new ForbiddenException('Project management is limited to your own area'),
    );
  });

  it('rejects project detail for members without project assignment', async () => {
    projectsRepository.findOne?.mockResolvedValue(createProject({ id: 2 }));

    await expect(service.findOne(2, memberActor)).rejects.toThrow(
      new ForbiddenException('Project access is limited to assigned projects'),
    );
  });

  it('replaces project metadata during updates', async () => {
    const project = createProject();
    const label = createProjectLabel({
      name: 'Frontend',
      normalizedName: 'frontend',
    });
    const link = createProjectLink({
      name: 'Design',
      url: 'https://figma.com/file/123',
    });
    const updatedProject = createProject({
      name: 'Portal actualizado',
      status: ProjectStatus.ACTIVE,
      labels: [label],
      links: [link],
    });

    projectsRepository.findOne
      ?.mockResolvedValueOnce(project)
      .mockResolvedValueOnce(updatedProject);
    projectLabelsRepository.find?.mockResolvedValue([label]);
    projectsRepository.save?.mockResolvedValue(project);
    projectLinksRepository.delete?.mockResolvedValue({ affected: 1 });
    projectLinksRepository.save?.mockResolvedValue([link]);

    await expect(
      service.update(
        1,
        {
          name: 'Portal actualizado',
          status: ProjectStatus.ACTIVE,
          labels: ['Frontend'],
          links: [{ name: 'Design', url: 'https://figma.com/file/123' }],
        },
        presidencyActor,
      ),
    ).resolves.toEqual(updatedProject);
    expect(projectLinksRepository.delete).toHaveBeenCalledWith({
      projectId: 1,
    });
    expect(projectsRepository.save).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Portal actualizado',
        status: ProjectStatus.ACTIVE,
        labels: [label],
      }),
    );
    expect(projectsRepository.findOne).toHaveBeenNthCalledWith(1, {
      where: { id: 1 },
      lock: { mode: 'pessimistic_write' },
    });
  });

  it('rejects project updates without any fields', async () => {
    await expect(service.update(1, {}, presidencyActor)).rejects.toThrow(
      new BadRequestException('At least one project field must be provided'),
    );
    expect(projectsRepository.findOne).not.toHaveBeenCalled();
    expect(projectsRepository.save).not.toHaveBeenCalled();
  });

  it('validates date updates using cleared nullable boundaries', async () => {
    const project = createProject({
      startDate: '2026-07-01',
      endDate: '2026-08-01',
    });
    const updatedProject = createProject({
      startDate: null,
      endDate: '2026-06-01',
    });

    projectsRepository.findOne
      ?.mockResolvedValueOnce(project)
      .mockResolvedValueOnce(updatedProject);
    projectsRepository.save?.mockResolvedValue(project);

    await expect(
      service.update(
        1,
        { startDate: null, endDate: '2026-06-01' },
        presidencyActor,
      ),
    ).resolves.toEqual(updatedProject);
    expect(projectsRepository.save).toHaveBeenCalledWith(
      expect.objectContaining({
        startDate: null,
        endDate: '2026-06-01',
      }),
    );
  });

  it('restores projects while preserving phases, team and status', async () => {
    const project = createProject({
      isArchived: true,
      phases: [createProjectPhase()],
      memberships: [createProjectMembership()],
      tasks: [{ id: 42 } as import('../tasks/entities/task.entity').Task],
    });
    const tasks = project.tasks;
    const phases = project.phases;
    const memberships = project.memberships;
    const status = project.status;
    projectsRepository.findOne?.mockResolvedValue(project);
    projectsRepository.save?.mockResolvedValue(project);
    await expect(service.restore(1, presidencyActor)).resolves.toMatchObject({
      isArchived: false,
      status,
    });
    expect(projectsRepository.save).toHaveBeenCalledWith(
      expect.objectContaining({ id: 1, isArchived: false }),
    );
    expect(auditService.record.mock.calls[0][2]).toBe(transactionManager);
    expect(project.tasks).toBe(tasks);
    expect(project.phases).toBe(phases);
    expect(project.memberships).toBe(memberships);
    expect(memberActivityService.refreshProjectMembers).toHaveBeenCalledWith(
      1,
      transactionManager,
    );
    expect(
      memberAvailabilityService.refreshProjectMembers,
    ).toHaveBeenCalledWith(1, transactionManager);
    expect(auditService.record).toHaveBeenCalledWith(
      presidencyActor,
      expect.objectContaining({
        action: 'restore',
        entityType: 'Project',
        entityId: 1,
      }),
      transactionManager,
    );
  });

  it.each([AreaRole.DIRECTIVA_DE_AREA, AreaRole.MIEMBRO])(
    'rejects project restoration by %s',
    async (role) => {
      await expect(service.restore(1, { role })).rejects.toThrow(
        ForbiddenException,
      );
      expect(projectsRepository.save).not.toHaveBeenCalled();
      expect(projectsRepository.findOne).not.toHaveBeenCalled();
    },
  );

  it('returns 404 for missing projects on restoration', async () => {
    projectsRepository.findOne?.mockResolvedValue(null);
    await expect(service.restore(99, presidencyActor)).rejects.toThrow(
      NotFoundException,
    );
    expect(projectsRepository.save).not.toHaveBeenCalled();
  });

  it('does not duplicate restoration or audit for active projects', async () => {
    projectsRepository.findOne?.mockResolvedValue(createProject());
    await service.restore(1, presidencyActor);
    expect(projectsRepository.save).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
    expect(memberActivityService.refreshProjectMembers).not.toHaveBeenCalled();
  });

  it('loads the restored response before the transaction completes', async () => {
    const project = createProject({ isArchived: true });
    const detail = createProject({ phases: [createProjectPhase()] });
    let active = false;
    const transactionalRepository = {
      findOne: jest.fn((options: { relations?: string[] }) => {
        expect(active).toBe(true);
        return Promise.resolve(options.relations ? detail : project);
      }),
      save: jest.fn().mockResolvedValue(detail),
    };
    projectsRepository.manager.transaction.mockImplementation(
      async (work: (manager: unknown) => Promise<unknown>) => {
        active = true;
        try {
          return await work({
            getRepository: (entity: typeof Project | typeof Task) =>
              entity === Task ? tasksRepository : transactionalRepository,
          });
        } finally {
          active = false;
        }
      },
    );
    await expect(service.restore(1, presidencyActor)).resolves.toBe(detail);
    expect(transactionalRepository.findOne).toHaveBeenLastCalledWith(
      expect.objectContaining({
        relations: [
          'area',
          'phases',
          'labels',
          'links',
          'memberships',
          'memberships.member',
        ],
      }),
    );
    expect(projectsRepository.findOne).not.toHaveBeenCalled();
  });

  it('archives projects', async () => {
    const project = createProject();
    const archivedProject = { ...project, isArchived: true };

    projectsRepository.findOne
      ?.mockResolvedValueOnce(project)
      .mockResolvedValueOnce(archivedProject);
    projectsRepository.save?.mockResolvedValue(archivedProject);

    await expect(service.archive(1, presidencyActor)).resolves.toEqual(
      archivedProject,
    );
    expect(projectsRepository.save).toHaveBeenCalledWith(
      expect.objectContaining({ id: 1, isArchived: true }),
    );
    expect(projectsRepository.manager.transaction).toHaveBeenCalledTimes(1);
    expect(
      memberAvailabilityService.refreshProjectMembers,
    ).toHaveBeenCalledWith(1, expect.anything());
    expect(auditService.record).toHaveBeenCalledWith(
      presidencyActor,
      expect.objectContaining({ action: 'archive', entityId: 1 }),
      expect.anything(),
    );
  });

  it('rejects updates and archiving outside an area leader own area', async () => {
    const project = createProject({
      areaId: 2,
      area: createArea({ id: 2 }),
    });
    projectsRepository.findOne?.mockResolvedValue(project);

    await expect(
      service.update(1, { name: 'Sin permiso' }, areaLeaderActor),
    ).rejects.toThrow(
      new ForbiddenException('Project management is limited to your own area'),
    );
    await expect(service.archive(1, areaLeaderActor)).rejects.toThrow(
      new ForbiddenException('Project management is limited to your own area'),
    );
    expect(projectsRepository.save).not.toHaveBeenCalled();
  });

  it('rejects moving a project outside an area leader own area', async () => {
    projectsRepository.findOne?.mockResolvedValue(createProject());

    await expect(
      service.update(1, { areaId: 2 }, areaLeaderActor),
    ).rejects.toThrow(
      new ForbiddenException('Project management is limited to your own area'),
    );
    expect(mockAreaService.findOne).not.toHaveBeenCalled();
    expect(projectsRepository.save).not.toHaveBeenCalled();
  });

  it('rejects an area change with an incompatible team while holding the project lock', async () => {
    const newArea = createArea({ id: 2 });
    const incompatibleMembership = createProjectMembership({
      member: createMember({
        memberships: [createAreaMembership({ areaId: 1 })],
      }),
    });

    projectsRepository.findOne?.mockResolvedValue(createProject());
    mockAreaService.findOne.mockResolvedValue(newArea);
    projectMembershipsRepository.find?.mockResolvedValue([
      incompatibleMembership,
    ]);

    await expect(
      service.update(1, { areaId: 2 }, presidencyActor),
    ).rejects.toThrow(
      new BadRequestException(
        'Cannot move project to area 2: member 1 does not belong to that area. Remove conflicting team members before changing the area.',
      ),
    );
    expect(mockAreaService.findOne).toHaveBeenCalledWith(2, transactionManager);
    expect(projectsRepository.findOne).toHaveBeenCalledWith({
      where: { id: 1 },
      lock: { mode: 'pessimistic_write' },
    });
    expect(projectMembershipsRepository.find).toHaveBeenCalledWith({
      where: { projectId: 1 },
      relations: ['member', 'member.memberships'],
    });
    expect(projectsRepository.save).not.toHaveBeenCalled();
  });

  it('lists phases for an existing project', async () => {
    const project = createProject();
    const phases = [createProjectPhase(), createProjectPhase({ id: 2 })];

    projectsRepository.findOne?.mockResolvedValue(project);
    projectPhasesRepository.find?.mockResolvedValue(phases);

    await expect(service.findPhases(1, presidencyActor)).resolves.toEqual(
      phases,
    );
    expect(projectPhasesRepository.find).toHaveBeenCalledWith({
      where: { projectId: 1 },
      order: { orderIndex: 'ASC' },
    });
  });

  it('rejects phase reads for members without project assignment', async () => {
    projectsRepository.findOne?.mockResolvedValue(createProject({ id: 2 }));

    await expect(service.findPhases(2, memberActor)).rejects.toThrow(
      new ForbiddenException('Project access is limited to assigned projects'),
    );
    expect(projectPhasesRepository.find).not.toHaveBeenCalled();
  });

  it('creates custom phases after the current last phase', async () => {
    const project = createProject();
    const lastPhase = createProjectPhase({ orderIndex: 4 });
    const phase = createProjectPhase({
      id: 5,
      name: 'Retrospective',
      description: 'Closeout notes',
      orderIndex: 5,
    });

    projectsRepository.findOne?.mockResolvedValue(project);
    projectPhasesRepository.findOne?.mockResolvedValue(lastPhase);
    projectPhasesRepository.create?.mockReturnValue(phase);
    projectPhasesRepository.save?.mockResolvedValue(phase);

    await expect(
      service.createPhase(
        1,
        {
          name: 'Retrospective',
          description: 'Closeout notes',
        },
        presidencyActor,
      ),
    ).resolves.toEqual(phase);
    expect(projectPhasesRepository.manager.transaction).toHaveBeenCalledTimes(
      1,
    );
    expect(projectsRepository.findOne).toHaveBeenCalledWith({
      where: { id: 1 },
      lock: { mode: 'pessimistic_write' },
    });
    expect(projectPhasesRepository.findOne).toHaveBeenCalledWith({
      where: { projectId: 1 },
      order: { orderIndex: 'DESC' },
    });
    expect(projectPhasesRepository.create).toHaveBeenCalledWith({
      name: 'Retrospective',
      description: 'Closeout notes',
      orderIndex: 5,
      projectId: project.id,
    });
  });

  it('rejects phase creation outside an area leader own area', async () => {
    projectsRepository.findOne?.mockResolvedValue(
      createProject({ areaId: 2, area: createArea({ id: 2 }) }),
    );

    await expect(
      service.createPhase(1, { name: 'Sin permiso' }, areaLeaderActor),
    ).rejects.toThrow(
      new ForbiddenException('Project management is limited to your own area'),
    );
    expect(projectPhasesRepository.save).not.toHaveBeenCalled();
  });

  it('updates phase names and descriptions', async () => {
    projectsRepository.findOne?.mockResolvedValue(createProject());
    const phase = createProjectPhase();
    const updatedPhase = createProjectPhase({
      name: 'Discovery',
      description: 'Initial work',
    });

    projectPhasesRepository.findOne
      ?.mockResolvedValueOnce(phase)
      .mockResolvedValueOnce(updatedPhase);
    projectPhasesRepository.update?.mockResolvedValue({ affected: 1 });

    await expect(
      service.updatePhase(
        1,
        1,
        {
          name: 'Discovery',
          description: 'Initial work',
        },
        presidencyActor,
      ),
    ).resolves.toEqual(updatedPhase);
    expect(projectPhasesRepository.findOne).toHaveBeenCalledWith({
      where: { id: 1, projectId: 1 },
    });
    expect(projectPhasesRepository.update).toHaveBeenCalledWith(
      { id: 1, projectId: 1 },
      {
        name: 'Discovery',
        description: 'Initial work',
      },
    );
    expect(projectPhasesRepository.save).not.toHaveBeenCalled();
  });

  it('returns existing phases without updating when phase updates are empty', async () => {
    projectsRepository.findOne?.mockResolvedValue(createProject());
    const phase = createProjectPhase();

    projectPhasesRepository.findOne
      ?.mockResolvedValueOnce(phase)
      .mockResolvedValueOnce(phase);

    await expect(
      service.updatePhase(1, 1, {}, presidencyActor),
    ).resolves.toEqual(phase);
    expect(projectPhasesRepository.update).not.toHaveBeenCalled();
    expect(projectPhasesRepository.save).not.toHaveBeenCalled();
  });

  it('reorders phases when every phase id is included exactly once', async () => {
    const project = createProject();
    const phases = [
      createProjectPhase({ id: 1, orderIndex: 1 }),
      createProjectPhase({ id: 2, name: 'Execution', orderIndex: 2 }),
      createProjectPhase({ id: 3, name: 'Review', orderIndex: 3 }),
    ];
    const reorderedPhases = [
      { ...phases[2], orderIndex: 1 },
      { ...phases[0], orderIndex: 2 },
      { ...phases[1], orderIndex: 3 },
    ];
    const reorderedPhaseUpdates = [
      { id: 3, orderIndex: 1 },
      { id: 1, orderIndex: 2 },
      { id: 2, orderIndex: 3 },
    ];

    projectsRepository.findOne?.mockResolvedValue(project);
    projectPhasesRepository.find
      ?.mockResolvedValueOnce(phases)
      .mockResolvedValueOnce(reorderedPhases);
    projectPhasesRepository.save?.mockResolvedValue(reorderedPhaseUpdates);

    await expect(
      service.reorderPhases(1, { phaseIds: [3, 1, 2] }, presidencyActor),
    ).resolves.toEqual(reorderedPhases);
    expect(projectPhasesRepository.manager.transaction).toHaveBeenCalledTimes(
      1,
    );
    expect(projectsRepository.findOne).toHaveBeenCalledWith({
      where: { id: 1 },
      lock: { mode: 'pessimistic_write' },
    });
    expect(projectPhasesRepository.save).toHaveBeenCalledWith(
      reorderedPhaseUpdates,
    );
  });

  it('rejects phase reorder requests that omit or include unknown phases', async () => {
    const project = createProject();
    const phases = [
      createProjectPhase({ id: 1, orderIndex: 1 }),
      createProjectPhase({ id: 2, name: 'Execution', orderIndex: 2 }),
    ];

    projectsRepository.findOne?.mockResolvedValue(project);
    projectPhasesRepository.find?.mockResolvedValue(phases);

    await expect(
      service.reorderPhases(1, { phaseIds: [1, 99] }, presidencyActor),
    ).rejects.toThrow(
      new BadRequestException(
        'phaseIds must include every project phase exactly once',
      ),
    );
    expect(projectPhasesRepository.save).not.toHaveBeenCalled();
  });

  it('rejects phase reorder requests with duplicate phase ids', async () => {
    const project = createProject();
    const phases = [
      createProjectPhase({ id: 1, orderIndex: 1 }),
      createProjectPhase({ id: 2, name: 'Execution', orderIndex: 2 }),
    ];

    projectsRepository.findOne?.mockResolvedValue(project);
    projectPhasesRepository.find?.mockResolvedValue(phases);

    await expect(
      service.reorderPhases(1, { phaseIds: [1, 1] }, presidencyActor),
    ).rejects.toThrow(
      new BadRequestException(
        'phaseIds must include every project phase exactly once',
      ),
    );
    expect(projectPhasesRepository.save).not.toHaveBeenCalled();
  });

  it('deletes a phase and compacts remaining phase order', async () => {
    const project = createProject();
    const phases = [
      createProjectPhase({ id: 1, orderIndex: 1 }),
      createProjectPhase({ id: 2, name: 'Execution', orderIndex: 2 }),
      createProjectPhase({ id: 3, name: 'Review', orderIndex: 3 }),
    ];
    const remainingPhaseUpdates = [
      { id: 1, orderIndex: 1 },
      { id: 3, orderIndex: 2 },
    ];

    projectsRepository.findOne?.mockResolvedValue(project);
    projectPhasesRepository.find?.mockResolvedValue(phases);
    projectPhasesRepository.remove?.mockResolvedValue(phases[1]);
    projectPhasesRepository.save?.mockResolvedValue(remainingPhaseUpdates);

    await expect(
      service.deletePhase(1, 2, presidencyActor),
    ).resolves.toBeUndefined();
    expect(projectPhasesRepository.manager.transaction).toHaveBeenCalledTimes(
      1,
    );
    expect(projectsRepository.findOne).toHaveBeenCalledWith({
      where: { id: 1 },
      lock: { mode: 'pessimistic_write' },
    });
    expect(projectPhasesRepository.remove).toHaveBeenCalledWith(phases[1]);
    expect(projectPhasesRepository.save).toHaveBeenCalledWith(
      remainingPhaseUpdates,
    );
  });

  it('rejects deleting the last project phase', async () => {
    const project = createProject();
    const phases = [createProjectPhase()];

    projectsRepository.findOne?.mockResolvedValue(project);
    projectPhasesRepository.find?.mockResolvedValue(phases);

    await expect(service.deletePhase(1, 1, presidencyActor)).rejects.toThrow(
      new BadRequestException('Projects must keep at least one phase'),
    );
    expect(projectPhasesRepository.remove).not.toHaveBeenCalled();
  });

  describe('addTeamMember', () => {
    it('adds an available area member to a project', async () => {
      const project = createProject();
      const member = createMember();
      const membership = createProjectMembership();

      projectsRepository.findOne?.mockResolvedValue(project);
      membersRepository.findOne?.mockResolvedValue(member);
      projectMembershipsRepository.findOne
        ?.mockResolvedValueOnce(null)
        .mockResolvedValueOnce(membership);
      projectMembershipsRepository.create?.mockReturnValue(membership);
      projectMembershipsRepository.save?.mockResolvedValue(membership);

      await expect(
        service.addTeamMember(
          1,
          { memberId: 1, role: ProjectRole.MEMBER },
          presidencyActor,
        ),
      ).resolves.toEqual(membership);
      expect(projectMembershipsRepository.create).toHaveBeenCalledWith({
        projectId: 1,
        memberId: 1,
        role: 'member',
      });
      expect(projectMembershipsRepository.save).toHaveBeenCalledWith(
        membership,
      );
      expect(projectsRepository.manager.transaction).toHaveBeenCalledTimes(1);
      expect(memberActivityService.refreshMembers).toHaveBeenCalledWith(
        [1],
        expect.anything(),
      );
      expect(memberAvailabilityService.refreshMembers).toHaveBeenCalledWith(
        [1],
        expect.anything(),
      );
      expect(projectsRepository.findOne).toHaveBeenCalledWith({
        where: { id: 1 },
        lock: { mode: 'pessimistic_write' },
      });
    });

    it('rejects when the member does not exist', async () => {
      projectsRepository.findOne?.mockResolvedValue(createProject());
      membersRepository.findOne?.mockResolvedValue(null);

      await expect(
        service.addTeamMember(
          1,
          { memberId: 99, role: ProjectRole.MEMBER },
          presidencyActor,
        ),
      ).rejects.toThrow(new NotFoundException('Member with ID 99 not found'));
      expect(projectMembershipsRepository.save).not.toHaveBeenCalled();
    });

    it('allows NOT_AVAILABLE members to be added to a project team per FR-23 and FR-32', async () => {
      const member = createMember({
        availabilityStatus: MemberAvailabilityStatus.NOT_AVAILABLE,
      });
      const membership = createProjectMembership({ member });

      projectsRepository.findOne?.mockResolvedValue(createProject());
      membersRepository.findOne?.mockResolvedValue(member);
      projectMembershipsRepository.findOne
        ?.mockResolvedValueOnce(null)
        .mockResolvedValueOnce(membership);
      projectMembershipsRepository.create?.mockReturnValue(membership);
      projectMembershipsRepository.save?.mockResolvedValue(membership);

      await expect(
        service.addTeamMember(
          1,
          { memberId: 1, role: ProjectRole.MEMBER },
          presidencyActor,
        ),
      ).resolves.toEqual(membership);
    });

    it('allows inactive members when their derived availability is available', async () => {
      const member = createMember({
        activityStatus: MemberActivityStatus.INACTIVE,
        availabilityStatus: MemberAvailabilityStatus.AVAILABLE,
      });
      const membership = createProjectMembership({ member });

      projectsRepository.findOne?.mockResolvedValue(createProject());
      membersRepository.findOne?.mockResolvedValue(member);
      projectMembershipsRepository.findOne
        ?.mockResolvedValueOnce(null)
        .mockResolvedValueOnce(membership);
      projectMembershipsRepository.create?.mockReturnValue(membership);
      projectMembershipsRepository.save?.mockResolvedValue(membership);

      await expect(
        service.addTeamMember(
          1,
          { memberId: 1, role: ProjectRole.MEMBER },
          presidencyActor,
        ),
      ).resolves.toEqual(membership);
    });

    it('rejects a member with DISABLED availability status', async () => {
      projectsRepository.findOne?.mockResolvedValue(createProject());
      membersRepository.findOne?.mockResolvedValue(
        createMember({ availabilityStatus: MemberAvailabilityStatus.DISABLED }),
      );

      await expect(
        service.addTeamMember(
          1,
          { memberId: 1, role: ProjectRole.MEMBER },
          presidencyActor,
        ),
      ).rejects.toThrow(
        new BadRequestException(
          'Disabled members cannot be added to a project team',
        ),
      );
      expect(projectMembershipsRepository.save).not.toHaveBeenCalled();
    });

    it('rejects a member that does not belong to the project area', async () => {
      const project = createProject({ areaId: 2, area: createArea({ id: 2 }) });
      const member = createMember({
        memberships: [createAreaMembership({ areaId: 1 })],
      });

      projectsRepository.findOne?.mockResolvedValue(project);
      membersRepository.findOne?.mockResolvedValue(member);

      await expect(
        service.addTeamMember(
          1,
          { memberId: 1, role: ProjectRole.MEMBER },
          presidencyActor,
        ),
      ).rejects.toThrow(
        new BadRequestException(
          'A member can only be assigned to a project of their own area',
        ),
      );
      expect(projectMembershipsRepository.save).not.toHaveBeenCalled();
    });

    it('rejects a member already assigned to the project', async () => {
      const project = createProject();
      const member = createMember();
      const existingMembership = createProjectMembership();

      projectsRepository.findOne?.mockResolvedValue(project);
      membersRepository.findOne?.mockResolvedValue(member);
      projectMembershipsRepository.findOne?.mockResolvedValue(
        existingMembership,
      );

      await expect(
        service.addTeamMember(
          1,
          { memberId: 1, role: ProjectRole.MEMBER },
          presidencyActor,
        ),
      ).rejects.toThrow(
        new ConflictException('Member is already assigned to this project'),
      );
      expect(projectMembershipsRepository.save).not.toHaveBeenCalled();
    });
  });

  describe('updateTeamMemberRole', () => {
    it('updates the role of an existing project membership', async () => {
      const membership = createProjectMembership();
      const updatedMembership = createProjectMembership({
        role: ProjectRole.REPRESENTATIVE,
      });

      projectsRepository.findOne?.mockResolvedValue(createProject());
      projectMembershipsRepository.findOne
        ?.mockResolvedValueOnce(membership)
        .mockResolvedValueOnce(updatedMembership);
      projectMembershipsRepository.save?.mockResolvedValue(updatedMembership);

      await expect(
        service.updateTeamMemberRole(
          1,
          1,
          { role: ProjectRole.REPRESENTATIVE },
          presidencyActor,
        ),
      ).resolves.toEqual(updatedMembership);
      expect(projectMembershipsRepository.save).toHaveBeenCalledWith(
        expect.objectContaining({ role: ProjectRole.REPRESENTATIVE }),
      );
    });

    it('rejects when the membership does not exist', async () => {
      projectsRepository.findOne?.mockResolvedValue(createProject());
      projectMembershipsRepository.findOne?.mockResolvedValue(null);

      await expect(
        service.updateTeamMemberRole(
          1,
          99,
          { role: ProjectRole.REPRESENTATIVE },
          presidencyActor,
        ),
      ).rejects.toThrow(
        new NotFoundException(
          'Membership for member 99 in project 1 not found',
        ),
      );
      expect(projectMembershipsRepository.save).not.toHaveBeenCalled();
    });
  });

  describe('removeTeamMember', () => {
    it('removes an existing project membership', async () => {
      const membership = createProjectMembership();

      projectsRepository.findOne?.mockResolvedValue(createProject());
      projectMembershipsRepository.findOne?.mockResolvedValue(membership);
      projectMembershipsRepository.remove?.mockResolvedValue(membership);

      await expect(
        service.removeTeamMember(1, 1, presidencyActor),
      ).resolves.toBeUndefined();
      expect(projectMembershipsRepository.remove).toHaveBeenCalledWith(
        membership,
      );
      expect(taskAssigneesRepository.findOne).toHaveBeenCalledWith({
        where: { projectMembershipId: membership.id },
        select: ['id'],
      });
    });

    it('rejects removing a member that still owns task assignments', async () => {
      const membership = createProjectMembership();

      projectsRepository.findOne?.mockResolvedValue(createProject());
      projectMembershipsRepository.findOne?.mockResolvedValue(membership);
      taskAssigneesRepository.findOne?.mockResolvedValue({ id: 1 });

      await expect(
        service.removeTeamMember(1, 1, presidencyActor),
      ).rejects.toThrow(
        new BadRequestException(
          'Reassign member tasks before removing them from the project team',
        ),
      );
      expect(projectMembershipsRepository.remove).not.toHaveBeenCalled();
    });

    it('rejects when the membership does not exist', async () => {
      projectsRepository.findOne?.mockResolvedValue(createProject());
      projectMembershipsRepository.findOne?.mockResolvedValue(null);

      await expect(
        service.removeTeamMember(1, 99, presidencyActor),
      ).rejects.toThrow(
        new NotFoundException(
          'Membership for member 99 in project 1 not found',
        ),
      );
      expect(projectMembershipsRepository.remove).not.toHaveBeenCalled();
    });
  });

  describe('progress calculation per phase and project [FR-43, FR-44]', () => {
    describe('calculateTaskProgress formula', () => {
      it('Case 1: Fase con 4 tareas, 3 en "Hecho" -> 75 %, no completa', () => {
        const tasks = [
          { status: TaskStatus.DONE },
          { status: TaskStatus.DONE },
          { status: TaskStatus.DONE },
          { status: TaskStatus.IN_PROGRESS },
        ];

        const result = calculateTaskProgress(tasks);

        expect(result).toEqual({
          totalTasks: 4,
          completedTasks: 3,
          progress: 75,
          progressPercentage: 75,
          isCompleted: false,
          isComplete: false,
          hasTasks: true,
        });
      });

      it('Case 2: Fase con 4 tareas, 4 en "Hecho" -> 100 %, completa', () => {
        const tasks = [
          { status: TaskStatus.DONE },
          { status: TaskStatus.DONE },
          { status: TaskStatus.DONE },
          { status: TaskStatus.DONE },
        ];

        const result = calculateTaskProgress(tasks);

        expect(result).toEqual({
          totalTasks: 4,
          completedTasks: 4,
          progress: 100,
          progressPercentage: 100,
          isCompleted: true,
          isComplete: true,
          hasTasks: true,
        });
      });

      it('Case 3: Fase sin tareas -> 0 %, marcada como "sin tareas", no completa', () => {
        const tasks: Array<{ status: TaskStatus }> = [];

        const result = calculateTaskProgress(tasks);

        expect(result).toEqual({
          totalTasks: 0,
          completedTasks: 0,
          progress: 0,
          progressPercentage: 0,
          isCompleted: false,
          isComplete: false,
          hasTasks: false,
        });
      });

      it('Case 4: Proyecto con 10 tareas, 2 sin fase, 5 en "Hecho" -> 50 %', () => {
        const tasks = [
          { status: TaskStatus.DONE },
          { status: TaskStatus.DONE },
          { status: TaskStatus.DONE },
          { status: TaskStatus.DONE },
          { status: TaskStatus.DONE },
          { status: TaskStatus.TODO },
          { status: TaskStatus.TODO },
          { status: TaskStatus.IN_PROGRESS },
          { status: TaskStatus.IN_PROGRESS },
          { status: TaskStatus.IN_REVIEW },
        ];

        const result = calculateTaskProgress(tasks);

        expect(result).toEqual({
          totalTasks: 10,
          completedTasks: 5,
          progress: 50,
          progressPercentage: 50,
          isCompleted: false,
          isComplete: false,
          hasTasks: true,
        });
      });

      it('Case 5: Proyecto sin tareas -> 0 %, "sin tareas"', () => {
        const tasks: Array<{ status: TaskStatus }> = [];

        const result = calculateTaskProgress(tasks);

        expect(result).toEqual({
          totalTasks: 0,
          completedTasks: 0,
          progress: 0,
          progressPercentage: 0,
          isCompleted: false,
          isComplete: false,
          hasTasks: false,
        });
      });
    });

    describe('service integration: phases and projects progress', () => {
      it('calculates phase progress correctly for Case 1, 2, and 3 via findPhases', async () => {
        const phase1 = createProjectPhase({ id: 10, name: 'Planificación' });
        const phase2 = createProjectPhase({ id: 20, name: 'Ejecución' });
        const phase3 = createProjectPhase({ id: 30, name: 'Revisión' });

        projectsRepository.findOne?.mockResolvedValue(createProject({ id: 1 }));
        projectPhasesRepository.find?.mockResolvedValue([
          phase1,
          phase2,
          phase3,
        ]);

        const mockTasks = [
          // Phase 1 (Case 1: 4 tasks, 3 DONE)
          { id: 1, phaseId: 10, projectId: 1, status: TaskStatus.DONE },
          { id: 2, phaseId: 10, projectId: 1, status: TaskStatus.DONE },
          { id: 3, phaseId: 10, projectId: 1, status: TaskStatus.DONE },
          { id: 4, phaseId: 10, projectId: 1, status: TaskStatus.IN_PROGRESS },
          // Phase 2 (Case 2: 4 tasks, 4 DONE)
          { id: 5, phaseId: 20, projectId: 1, status: TaskStatus.DONE },
          { id: 6, phaseId: 20, projectId: 1, status: TaskStatus.DONE },
          { id: 7, phaseId: 20, projectId: 1, status: TaskStatus.DONE },
          { id: 8, phaseId: 20, projectId: 1, status: TaskStatus.DONE },
          // Phase 3 (Case 3: 0 tasks)
        ] as Task[];

        tasksRepository.find?.mockResolvedValue(mockTasks);

        const result = await service.findPhases(1, presidencyActor);

        // Case 1 verification
        expect(result[0].totalTasks).toBe(4);
        expect(result[0].completedTasks).toBe(3);
        expect(result[0].progress).toBe(75);
        expect(result[0].isCompleted).toBe(false);
        expect(result[0].hasTasks).toBe(true);

        // Case 2 verification
        expect(result[1].totalTasks).toBe(4);
        expect(result[1].completedTasks).toBe(4);
        expect(result[1].progress).toBe(100);
        expect(result[1].isCompleted).toBe(true);
        expect(result[1].hasTasks).toBe(true);

        // Case 3 verification
        expect(result[2].totalTasks).toBe(0);
        expect(result[2].completedTasks).toBe(0);
        expect(result[2].progress).toBe(0);
        expect(result[2].isCompleted).toBe(false);
        expect(result[2].hasTasks).toBe(false);
      });

      it('Case 4: calculates project progress with 10 tasks, 2 without phase, 5 DONE', async () => {
        const phase1 = createProjectPhase({ id: 10, name: 'Fase 1' });
        const project = createProject({
          id: 1,
          phases: [phase1],
        });

        projectsRepository.findOne?.mockResolvedValue(project);

        const mockTasks = [
          // 8 tasks in Phase 1 (3 DONE, 5 IN_PROGRESS)
          { id: 1, phaseId: 10, projectId: 1, status: TaskStatus.DONE },
          { id: 2, phaseId: 10, projectId: 1, status: TaskStatus.DONE },
          { id: 3, phaseId: 10, projectId: 1, status: TaskStatus.DONE },
          { id: 4, phaseId: 10, projectId: 1, status: TaskStatus.IN_PROGRESS },
          { id: 5, phaseId: 10, projectId: 1, status: TaskStatus.IN_PROGRESS },
          { id: 6, phaseId: 10, projectId: 1, status: TaskStatus.IN_PROGRESS },
          { id: 7, phaseId: 10, projectId: 1, status: TaskStatus.IN_PROGRESS },
          { id: 8, phaseId: 10, projectId: 1, status: TaskStatus.IN_PROGRESS },
          // 2 tasks without phase (phaseId: null) (2 DONE) -> total 5 DONE out of 10
          { id: 9, phaseId: null, projectId: 1, status: TaskStatus.DONE },
          { id: 10, phaseId: null, projectId: 1, status: TaskStatus.DONE },
        ] as Task[];

        tasksRepository.find?.mockResolvedValue(mockTasks);

        const result = await service.findOne(1, presidencyActor);

        // Project totals include unphased tasks
        expect(result.totalTasks).toBe(10);
        expect(result.completedTasks).toBe(5);
        expect(result.progress).toBe(50);
        expect(result.hasTasks).toBe(true);
        expect(result.isCompleted).toBe(false);

        // Phase 1 totals DO NOT include unphased tasks
        expect(result.phases[0].totalTasks).toBe(8);
        expect(result.phases[0].completedTasks).toBe(3);
        expect(result.phases[0].progress).toBe(38); // 3/8 = 37.5% -> rounded to 38%
        expect(result.phases[0].hasTasks).toBe(true);
        expect(result.phases[0].isCompleted).toBe(false);
      });

      it('Case 5: calculates project progress with 0 tasks (empty project)', async () => {
        const project = createProject({
          id: 1,
          phases: [],
        });

        projectsRepository.findOne?.mockResolvedValue(project);
        tasksRepository.find?.mockResolvedValue([]);

        const result = await service.findOne(1, presidencyActor);

        expect(result.totalTasks).toBe(0);
        expect(result.completedTasks).toBe(0);
        expect(result.progress).toBe(0);
        expect(result.hasTasks).toBe(false);
        expect(result.isCompleted).toBe(false);
      });

      it('excludes tasks created or updated after snapshotAt when calculating progress for disabled members', async () => {
        const snapshotAt = new Date('2026-08-01T10:00:00.000Z');
        const disabledActor: RequestAccessActor = {
          role: AreaRole.MIEMBRO,
          projectIds: ['1'],
          readOnly: true,
          snapshotAt,
        };

        const phase1 = createProjectPhase({ id: 10, name: 'Fase 1' });
        const project = createProject({
          id: 1,
          phases: [phase1],
          memberships: [
            createProjectMembership({
              memberId: 1,
              projectId: 1,
            }),
          ],
        });

        projectsRepository.findOne?.mockResolvedValue(project);

        const allTasks = [
          // Tarea 1: anterior al corte, DONE
          {
            id: 1,
            phaseId: 10,
            projectId: 1,
            status: TaskStatus.DONE,
            createdAt: new Date('2026-07-10T10:00:00.000Z'),
            updatedAt: new Date('2026-07-10T10:00:00.000Z'),
          },
          // Tarea 2: anterior al corte, IN_PROGRESS
          {
            id: 2,
            phaseId: 10,
            projectId: 1,
            status: TaskStatus.IN_PROGRESS,
            createdAt: new Date('2026-07-15T10:00:00.000Z'),
            updatedAt: new Date('2026-07-15T10:00:00.000Z'),
          },
          // Tarea 3: creada después del corte (posterior al corte), DONE
          {
            id: 3,
            phaseId: 10,
            projectId: 1,
            status: TaskStatus.DONE,
            createdAt: new Date('2026-08-10T10:00:00.000Z'),
            updatedAt: new Date('2026-08-10T10:00:00.000Z'),
          },
          // Tarea 4: creada antes pero modificada después del corte, DONE
          {
            id: 4,
            phaseId: 10,
            projectId: 1,
            status: TaskStatus.DONE,
            createdAt: new Date('2026-07-10T10:00:00.000Z'),
            updatedAt: new Date('2026-08-05T10:00:00.000Z'),
          },
        ] as Task[];

        tasksRepository.find?.mockImplementation(
          (options?: { where?: FindOptionsWhere<Task> }) => {
            const where = options?.where;
            const createdAtFilter = where?.createdAt as
              | FindOperator<Date>
              | undefined;
            const cutoff = createdAtFilter?.value;
            if (cutoff instanceof Date) {
              return Promise.resolve(
                allTasks.filter(
                  (t) => t.createdAt <= cutoff && t.updatedAt <= cutoff,
                ),
              );
            }
            return Promise.resolve(allTasks);
          },
        );

        // 1. Verificación en findOne (detalle del proyecto y sus fases)
        const projectResult = await service.findOne(1, disabledActor);

        expect(projectResult.totalTasks).toBe(2);
        expect(projectResult.completedTasks).toBe(1);
        expect(projectResult.progress).toBe(50);
        expect(projectResult.hasTasks).toBe(true);
        expect(projectResult.isCompleted).toBe(false);

        expect(projectResult.phases[0].totalTasks).toBe(2);
        expect(projectResult.phases[0].completedTasks).toBe(1);
        expect(projectResult.phases[0].progress).toBe(50);
        expect(projectResult.phases[0].isCompleted).toBe(false);

        expect(tasksRepository.find).toHaveBeenCalledWith({
          where: {
            projectId: 1,
            createdAt: LessThanOrEqual(snapshotAt),
            updatedAt: LessThanOrEqual(snapshotAt),
          },
          select: ['id', 'status', 'phaseId', 'projectId'],
        });

        // 2. Verificación en findPhases
        projectPhasesRepository.find?.mockResolvedValue([phase1]);
        const phasesResult = await service.findPhases(1, disabledActor);

        expect(phasesResult[0].totalTasks).toBe(2);
        expect(phasesResult[0].completedTasks).toBe(1);
        expect(phasesResult[0].progress).toBe(50);
        expect(phasesResult[0].isCompleted).toBe(false);

        expect(tasksRepository.find).toHaveBeenCalledWith({
          where: {
            projectId: 1,
            createdAt: LessThanOrEqual(snapshotAt),
            updatedAt: LessThanOrEqual(snapshotAt),
          },
          select: ['id', 'status', 'phaseId', 'projectId'],
        });

        // 3. Verificación en findAll
        projectsRepository.findAndCount?.mockResolvedValue([[project], 1]);
        const listResult = await service.findAll({}, disabledActor);

        expect(listResult.data[0].totalTasks).toBe(2);
        expect(listResult.data[0].completedTasks).toBe(1);
        expect(listResult.data[0].progress).toBe(50);

        expect(tasksRepository.find).toHaveBeenCalledWith({
          where: {
            projectId: In([1]),
            createdAt: LessThanOrEqual(snapshotAt),
            updatedAt: LessThanOrEqual(snapshotAt),
          },
          select: ['id', 'status', 'phaseId', 'projectId'],
        });
      });
    });
  });
});
