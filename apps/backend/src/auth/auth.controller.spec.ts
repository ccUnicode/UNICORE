/* eslint-disable @typescript-eslint/unbound-method */
import { AreaRole } from '../common/enums/area-role.enum';
import { MemberActivityStatus } from '../members/enums/member-activity-status.enum';
import { MemberAvailabilityStatus } from '../members/enums/member-availability-status.enum';
import { Member } from '../members/member.entity';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { LoginRateLimitService } from './login-rate-limit.service';

describe('AuthController', () => {
  const authService = {
    login: jest.fn(),
  } as unknown as AuthService;
  const release = jest.fn();
  const loginRateLimit = {
    beginAttempt: jest.fn(() => ({ release })),
  } as unknown as LoginRateLimitService;
  const controller = new AuthController(authService, loginRateLimit);
  const loginDto = {
    studentCode: '20260001',
    password: 'a-secure-password',
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('rate limits login by client IP and account', async () => {
    const response = {
      accessToken: 'signed-token',
      tokenType: 'Bearer' as const,
      member: { id: 1, role: AreaRole.PRESIDENCIA } as Member,
    };
    jest.mocked(authService.login).mockResolvedValue(response);

    await expect(controller.login('10.0.0.1', loginDto)).resolves.toBe(
      response,
    );
    expect(loginRateLimit.beginAttempt).toHaveBeenCalledWith(
      '10.0.0.1',
      '20260001',
    );
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('releases concurrency capacity after a failed login', async () => {
    jest.mocked(authService.login).mockRejectedValue(new Error('invalid'));

    await expect(controller.login('10.0.0.1', loginDto)).rejects.toThrow(
      'invalid',
    );
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('uses the authenticated role when filtering the own profile', () => {
    const member = {
      id: 1,
      role: AreaRole.DIRECTIVA_DE_AREA,
      studentCode: '20260001',
      skills: [{ id: 1, name: 'typescript' }],
      activityStatus: MemberActivityStatus.ACTIVE,
      availabilityStatus: MemberAvailabilityStatus.AVAILABLE,
    } as Member;
    const response = controller.me(member, { role: AreaRole.MIEMBRO });

    expect(response.id).toBe(1);
    expect(response).not.toHaveProperty('studentCode');
    expect(response).not.toHaveProperty('skills');
    expect(response).not.toHaveProperty('activityStatus');
    expect(response).not.toHaveProperty('availabilityStatus');
    expect(
      controller.me(member, { role: AreaRole.PRESIDENCIA }).skills,
    ).toEqual([{ id: 1, name: 'typescript' }]);
  });
});
