import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, ILike, Not, Repository } from 'typeorm';
import { AreaRole } from '../common/enums/area-role.enum';
import { RequestAccessActor } from '../common/interfaces/request-access-actor.interface';
import { parseAreaId } from '../common/utils/parse-area-id.util';
import { CreateAreaDto } from './dto/create-area.dto';
import { UpdateAreaDto } from './dto/update-area.dto';
import { Area } from './entities/area.entity';
import { AuditService } from '../audit/audit.service';

@Injectable()
export class AreaService {
  constructor(
    @InjectRepository(Area)
    private readonly areaRepository: Repository<Area>,
    private readonly auditService: AuditService,
  ) {}

  async create(
    createAreaDto: CreateAreaDto,
    accessActor?: RequestAccessActor,
  ): Promise<Area> {
    const existingArea = await this.areaRepository.findOne({
      where: { name: ILike(createAreaDto.name) },
    });
    if (existingArea) {
      throw new ConflictException(
        `Area with name "${createAreaDto.name}" already exists`,
      );
    }

    const area = this.areaRepository.create(createAreaDto);
    const savedArea = await this.areaRepository.save(area);

    if (accessActor) {
      await this.auditService.record(accessActor, {
        action: 'create',
        entityType: 'Area',
        entityId: savedArea.id,
        areaId: savedArea.id,
        metadata: { name: savedArea.name },
      });
    }

    return savedArea;
  }

  async findAll(includeArchived = false): Promise<Area[]> {
    return this.areaRepository.find({
      ...(includeArchived ? {} : { where: { isArchived: false } }),
      order: { name: 'ASC' },
    });
  }

  async findOne(id: number, entityManager?: EntityManager): Promise<Area> {
    const repository =
      entityManager?.getRepository(Area) ?? this.areaRepository;
    const area = await repository.findOne({
      where: { id, isArchived: false },
    });
    if (!area) {
      throw new NotFoundException(`Area with ID "${id}" not found`);
    }
    return area;
  }

  async update(
    id: number,
    updateAreaDto: UpdateAreaDto,
    accessActor?: RequestAccessActor,
  ): Promise<Area> {
    const area = await this.findOne(id);

    if (updateAreaDto.name) {
      const existingArea = await this.areaRepository.findOne({
        where: { name: ILike(updateAreaDto.name), id: Not(id) },
      });

      if (existingArea) {
        throw new ConflictException(
          `Area with name "${updateAreaDto.name}" already exists`,
        );
      }
    }

    // Merge the updates into the existing area
    Object.assign(area, updateAreaDto);

    const savedArea = await this.areaRepository.save(area);

    if (accessActor) {
      await this.auditService.record(accessActor, {
        action: 'update',
        entityType: 'Area',
        entityId: savedArea.id,
        areaId: savedArea.id,
        metadata: { name: savedArea.name },
      });
    }

    return savedArea;
  }

  async archive(
    id: number,
    confirmName: string,
    accessActor?: RequestAccessActor,
  ): Promise<Area> {
    const area = await this.findOne(id);

    if (confirmName !== area.name) {
      throw new BadRequestException(
        'confirmName must exactly match the area name',
      );
    }

    area.isArchived = true;
    const savedArea = await this.areaRepository.save(area);

    if (accessActor) {
      await this.auditService.record(accessActor, {
        action: 'archive',
        entityType: 'Area',
        entityId: savedArea.id,
        areaId: savedArea.id,
        metadata: { name: savedArea.name },
      });
    }

    return savedArea;
  }

  async restore(id: number, accessActor: RequestAccessActor): Promise<Area> {
    if (accessActor.role !== AreaRole.PRESIDENCIA) {
      throw new ForbiddenException('Only Presidencia can restore areas');
    }
    return this.areaRepository.manager.transaction(async (entityManager) => {
      const repository = entityManager.getRepository(Area);
      const area = await repository.findOne({
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!area) {
        throw new NotFoundException(`Area with ID "${id}" not found`);
      }
      if (!area.isArchived) return area;
      area.isArchived = false;
      const savedArea = await repository.save(area);
      await this.auditService.record(
        accessActor,
        {
          action: 'restore',
          entityType: 'Area',
          entityId: savedArea.id,
          areaId: savedArea.id,
          metadata: { name: savedArea.name },
        },
        entityManager,
      );
      return savedArea;
    });
  }

  async findAccessible(
    accessActor: RequestAccessActor,
    includeArchived = false,
  ): Promise<Area[]> {
    if (accessActor.role === AreaRole.PRESIDENCIA) {
      return this.findAll(includeArchived);
    }

    if (accessActor.role === AreaRole.DIRECTIVA_DE_AREA) {
      return [await this.findOne(parseAreaId(accessActor.areaId))];
    }

    throw new ForbiddenException('You do not have permission to list areas');
  }
}
