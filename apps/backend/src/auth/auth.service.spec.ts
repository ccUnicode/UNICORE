/* eslint-disable @typescript-eslint/unbound-method */
import {
  ConflictException,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Repository } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import { AreaRole } from '../common/enums/area-role.enum';
import { MemberActivityStatus } from '../members/enums/member-activity-status.enum';
import { MemberAvailabilityStatus } from '../members/enums/member-availability-status.enum';
import { Member } from '../members/member.entity';
import { MembersService } from '../members/members.service';
import { toMemberResponse } from '../members/utils/member-response.util';
import { AuthTokenService } from './auth-token.service';
import { AuthService } from './auth.service';
import { PasswordService } from './password.service';

describe('AuthService', () => {
  const queryBuilder = {
    leftJoinAndSelect: jest.fn(),
    addSelect: jest.fn(),
    where: jest.fn(),
    andWhere: jest.fn(),
    getOne: jest.fn(),
    getCount: jest.fn(),
  };
  const entityManager = {
    query: jest.fn(),
    getRepository: jest.fn(),
  };
  const transaction = jest.fn(
    async (callback: (manager: typeof entityManager) => Promise<unknown>) =>
      callback(entityManager),
  );
  const membersRepository = {
    count: jest.fn(),
    createQueryBuilder: jest.fn(),
    findOne: jest.fn(),
    update: jest.fn(),
    manager: {
      transaction,
    },
  } as unknown as Repository<Member>;
  const membersService = {
    create: jest.fn(),
  } as unknown as MembersService;
  const passwordService = {
    hash: jest.fn(),
    verify: jest.fn(),
  } as unknown as PasswordService;
  const tokenService = {
    sign: jest.fn(),
  } as unknown as AuthTokenService;
  const auditService = { record: jest.fn() } as unknown as AuditService;
  const bootstrapSecret = 'bootstrap-secret-that-is-at-least-32-characters';
  const config = {
    get: jest.fn((key: string) =>
      key === 'AUTH_BOOTSTRAP_SECRET' ? bootstrapSecret : undefined,
    ),
  } as unknown as ConfigService;

  let service: AuthService;

  beforeEach(() => {
    jest.clearAllMocks();
    queryBuilder.leftJoinAndSelect.mockReturnValue(queryBuilder);
    queryBuilder.addSelect.mockReturnValue(queryBuilder);
    queryBuilder.where.mockReturnValue(queryBuilder);
    queryBuilder.andWhere.mockReturnValue(queryBuilder);
    entityManager.getRepository.mockReturnValue(membersRepository);
    jest
      .mocked(membersRepository.createQueryBuilder)
      .mockReturnValue(queryBuilder as never);
    service = new AuthService(
      membersRepository,
      membersService,
      passwordService,
      tokenService,
      config,
      auditService,
    );
  });

  it('bootstraps an existing Presidencia member before any password exists', async () => {
    const member = {
      id: 4,
      role: AreaRole.PRESIDENCIA,
      institution: 'UNI',
      studentCode: '20260004',
      activityStatus: MemberActivityStatus.INACTIVE,
      sessionVersion: 0,
    } as Member;

    queryBuilder.getCount.mockResolvedValue(0);
    jest.mocked(membersRepository.findOne).mockResolvedValue(member);
    jest.mocked(passwordService.hash).mockResolvedValue('stored-hash');
    jest.mocked(tokenService.sign).mockReturnValue('signed-token');

    await expect(
      service.bootstrap({
        bootstrapSecret,
        memberId: 4,
        password: 'a-secure-password',
      }),
    ).resolves.toEqual({
      accessToken: 'signed-token',
      tokenType: 'Bearer',
      member: toMemberResponse(member, AreaRole.PRESIDENCIA),
    });
    expect(membersRepository.update).toHaveBeenCalledWith(4, {
      passwordHash: 'stored-hash',
      sessionVersion: 1,
    });
    expect(tokenService.sign).toHaveBeenCalledWith(4, 1);
    expect(entityManager.query).toHaveBeenCalledWith(
      'SELECT pg_advisory_xact_lock($1::bigint)',
      [1973111041],
    );
  });

  it('rejects bootstrap after an account password exists', async () => {
    queryBuilder.getCount.mockResolvedValue(1);

    await expect(
      service.bootstrap({
        bootstrapSecret,
        memberId: 4,
        password: 'a-secure-password',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('rejects an invalid bootstrap secret before reading account state', async () => {
    await expect(
      service.bootstrap({
        bootstrapSecret: 'invalid-secret-that-is-at-least-32-characters',
        memberId: 4,
        password: 'a-secure-password',
      }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(transaction).not.toHaveBeenCalled();
  });

  it.each([
    {
      label: 'external',
      member: {
        institution: 'PUCP',
        studentCode: '20260004',
        activityStatus: MemberActivityStatus.ACTIVE,
      },
    },
    {
      label: 'without a student code',
      member: {
        institution: 'UNI',
        studentCode: null,
        activityStatus: MemberActivityStatus.ACTIVE,
      },
    },
  ])(
    'rejects bootstrap for a $label Presidencia member',
    async ({ member }) => {
      queryBuilder.getCount.mockResolvedValue(0);
      jest.mocked(membersRepository.findOne).mockResolvedValue({
        id: 4,
        role: AreaRole.PRESIDENCIA,
        sessionVersion: 0,
        ...member,
      } as Member);

      await expect(
        service.bootstrap({
          bootstrapSecret,
          memberId: 4,
          password: 'a-secure-password',
        }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(membersRepository.update).not.toHaveBeenCalled();
    },
  );

  it('returns a token for valid credentials without exposing the hash', async () => {
    const member = {
      id: 7,
      institution: 'UNI',
      studentCode: '20260007',
      passwordHash: 'stored-hash',
      activityStatus: MemberActivityStatus.ACTIVE,
      sessionVersion: 5,
    } as Member;

    queryBuilder.getOne.mockResolvedValue(member);
    jest.mocked(passwordService.verify).mockResolvedValue(true);
    jest.mocked(tokenService.sign).mockReturnValue('signed-token');

    const response = await service.login({
      studentCode: '20260007',
      password: 'a-secure-password',
    });

    expect(response).toMatchObject({
      accessToken: 'signed-token',
      tokenType: 'Bearer',
    });
    expect(response.member.passwordHash).toBeUndefined();
    expect(queryBuilder.leftJoinAndSelect).toHaveBeenCalledWith(
      'member.skills',
      'skills',
    );
    expect(tokenService.sign).toHaveBeenCalledWith(7, 5);
    expect(queryBuilder.where).toHaveBeenCalledWith(
      'member.institution = :institution',
      { institution: 'UNI' },
    );
    expect(queryBuilder.andWhere).toHaveBeenCalledWith(
      'member.studentCode = :studentCode',
      { studentCode: '20260007' },
    );
  });

  it.each([AreaRole.PRESIDENCIA, AreaRole.DIRECTIVA_DE_AREA, AreaRole.MIEMBRO])(
    'limits internal fields in the login response for %s',
    async (role) => {
      queryBuilder.getOne.mockResolvedValue({
        id: 8,
        institution: 'UNI',
        studentCode: '20260008',
        passwordHash: 'stored-hash',
        activityStatus: MemberActivityStatus.INACTIVE,
        availabilityStatus: MemberAvailabilityStatus.AVAILABLE,
        skills: [{ id: 1, name: 'typescript' }],
        role,
      } as Member);
      jest.mocked(passwordService.verify).mockResolvedValue(true);
      jest.mocked(tokenService.sign).mockReturnValue('signed-token');

      const response = await service.login({
        studentCode: '20260008',
        password: 'a-secure-password',
      });

      expect(response.accessToken).toBe('signed-token');
      expect(response.member).not.toHaveProperty('passwordHash');
      if (role === AreaRole.MIEMBRO) {
        for (const field of [
          'studentCode',
          'skills',
          'activityStatus',
          'availabilityStatus',
        ]) {
          expect(response.member).not.toHaveProperty(field);
        }
      } else {
        expect(response.member).toMatchObject({
          studentCode: '20260008',
          skills: [{ id: 1, name: 'typescript' }],
          activityStatus: MemberActivityStatus.INACTIVE,
          availabilityStatus: MemberAvailabilityStatus.AVAILABLE,
        });
      }
    },
  );

  it('filters disabled login responses using the frozen member role', async () => {
    queryBuilder.getOne.mockResolvedValue({
      id: 8,
      institution: 'UNI',
      studentCode: '20260008',
      passwordHash: 'stored-hash',
      role: AreaRole.DIRECTIVA_DE_AREA,
      skills: [{ id: 1, name: 'typescript' }],
      availabilityStatus: MemberAvailabilityStatus.DISABLED,
      disabledAccessSnapshot: {
        role: AreaRole.MIEMBRO,
        areaId: 3,
        projectIds: [],
      },
    } as unknown as Member);
    jest.mocked(passwordService.verify).mockResolvedValue(true);
    jest.mocked(tokenService.sign).mockReturnValue('signed-token');

    const response = await service.login({
      studentCode: '20260008',
      password: 'a-secure-password',
    });

    expect(response.member).toMatchObject({
      role: AreaRole.MIEMBRO,
      readOnly: true,
    });
    expect(response.member).not.toHaveProperty('studentCode');
    expect(response.member).not.toHaveProperty('skills');
  });

  it('performs password verification when the student code is unknown', async () => {
    queryBuilder.getOne.mockResolvedValue(null);
    jest.mocked(passwordService.verify).mockResolvedValue(false);

    await expect(
      service.login({
        studentCode: 'unknown',
        password: 'a-secure-password',
      }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(passwordService.verify).toHaveBeenCalledWith(
      'a-secure-password',
      expect.stringMatching(/^scrypt\$16384\$8\$1\$/),
    );
  });

  it('allows login for disabled members in read-only mode', async () => {
    const member = {
      id: 7,
      institution: 'UNI',
      studentCode: '20260007',
      passwordHash: 'stored-hash',
      activityStatus: MemberActivityStatus.ACTIVE,
      availabilityStatus: MemberAvailabilityStatus.DISABLED,
      sessionVersion: 5,
    } as Member;

    queryBuilder.getOne.mockResolvedValue(member);
    jest.mocked(passwordService.verify).mockResolvedValue(true);

    await expect(
      service.login({
        studentCode: '20260007',
        password: 'a-secure-password',
      }),
    ).resolves.toMatchObject({
      accessToken: 'signed-token',
      member: { readOnly: true },
    });
  });

  it('allows login in read-only mode for disabled members even if they are inactive', async () => {
    const member = {
      id: 9,
      institution: 'UNI',
      studentCode: '20260009',
      passwordHash: 'stored-hash',
      activityStatus: MemberActivityStatus.INACTIVE,
      availabilityStatus: MemberAvailabilityStatus.DISABLED,
      sessionVersion: 2,
    } as Member;

    queryBuilder.getOne.mockResolvedValue(member);
    jest.mocked(passwordService.verify).mockResolvedValue(true);

    await expect(
      service.login({
        studentCode: '20260009',
        password: 'a-secure-password',
      }),
    ).resolves.toMatchObject({
      accessToken: 'signed-token',
      member: { readOnly: true },
    });
  });

  it('allows login for inactive members with valid credentials per FR-21', async () => {
    const member = {
      id: 8,
      institution: 'UNI',
      studentCode: '20260008',
      passwordHash: 'stored-hash',
      activityStatus: MemberActivityStatus.INACTIVE,
      availabilityStatus: MemberAvailabilityStatus.AVAILABLE,
      sessionVersion: 1,
    } as Member;

    queryBuilder.getOne.mockResolvedValue(member);
    jest.mocked(passwordService.verify).mockResolvedValue(true);
    jest.mocked(tokenService.sign).mockReturnValue('signed-token');

    await expect(
      service.login({
        studentCode: '20260008',
        password: 'a-secure-password',
      }),
    ).resolves.toMatchObject({
      accessToken: 'signed-token',
    });
  });

  it('rejects login with UnauthorizedException for inactive members with invalid credentials without revealing status', async () => {
    const member = {
      id: 8,
      institution: 'UNI',
      studentCode: '20260008',
      passwordHash: 'stored-hash',
      activityStatus: MemberActivityStatus.INACTIVE,
      sessionVersion: 1,
    } as Member;

    queryBuilder.getOne.mockResolvedValue(member);
    jest.mocked(passwordService.verify).mockResolvedValue(false);

    await expect(
      service.login({
        studentCode: '20260008',
        password: 'wrong-password',
      }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('increments the session version and records the password change', async () => {
    jest.mocked(membersRepository.findOne).mockResolvedValue({
      id: 7,
      sessionVersion: 5,
    } as Member);
    jest.mocked(passwordService.hash).mockResolvedValue('new-hash');

    const actor = { role: AreaRole.PRESIDENCIA, memberId: '1' };
    await service.setMemberPassword(7, 'a-new-secure-password', actor);
    expect(membersRepository.findOne).toHaveBeenCalledWith({
      where: { id: 7 },
      lock: { mode: 'pessimistic_write' },
    });
    expect(membersRepository.update).toHaveBeenCalledWith(7, {
      passwordHash: 'new-hash',
      sessionVersion: 6,
    });
    expect(auditService.record).toHaveBeenCalledWith(
      actor,
      { action: 'set_password', entityType: 'Member', entityId: 7 },
      entityManager,
      { required: true },
    );
  });
});
