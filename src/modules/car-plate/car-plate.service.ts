import { MongoServerError, ObjectId } from 'mongodb';
import { CarPlateRepository } from './car-plate.repository';
import { CarPlateDocument, CreateCarPlateDto, normalizePlate } from './car-plate.types';
import { TelegramUser } from '../../shared/types/telegram.types';

const DUPLICATE_KEY_ERROR_CODE = 11000;

export interface CarPlateSearchResult {
  /** Номера, подходящие под запрос; все номера чата, если запрос пуст */
  plates: CarPlateDocument[];
  /** Сколько всего номеров в чате — ноль означает, что искать было негде */
  total: number;
}

/** Поиск как в Mini App: номер содержит нормализованный запрос или имя содержит запрос без учёта регистра */
export const filterPlates = (plates: CarPlateDocument[], rawQuery: string): CarPlateDocument[] => {
  const trimmed = rawQuery.trim();
  if (!trimmed) return plates;

  const normalizedQuery = normalizePlate(trimmed);
  const lowerQuery = trimmed.toLowerCase();
  // запрос из одних разделителей («…») нормализуется в пустую строку, а та содержится в любом номере
  const matchesPlate = normalizedQuery.length > 0;
  return plates.filter(
    (plate) =>
      (matchesPlate && plate.plate.includes(normalizedQuery)) ||
      plate.name.toLowerCase().includes(lowerQuery),
  );
};

export class CarPlateNotFoundError extends Error {
  constructor() {
    super('Номер не найден');
    this.name = 'CarPlateNotFoundError';
  }
}

export class DuplicatePlateError extends Error {
  constructor() {
    super('Этот номер уже сохранён в этом чате');
    this.name = 'DuplicatePlateError';
  }
}

export class CarPlateService {
  constructor(private readonly repository: CarPlateRepository) {}

  public async getPlates(chatId: number): Promise<CarPlateDocument[]> {
    return this.repository.getByChat(chatId);
  }

  /** Пустой запрос — все номера чата */
  public async searchPlates(chatId: number, rawQuery: string): Promise<CarPlateSearchResult> {
    const plates = await this.repository.getByChat(chatId);
    return { plates: filterPlates(plates, rawQuery), total: plates.length };
  }

  public async createPlate(
    chatId: number,
    creator: TelegramUser,
    dto: CreateCarPlateDto,
  ): Promise<void> {
    try {
      await this.repository.create({
        chatId,
        plate: dto.plate,
        name: dto.name,
        format: 'ru',
        createdAt: new Date(),
        createdBy: creator.id,
        creatorFirstName: creator.first_name,
        creatorUsername: creator.username,
      });
    } catch (error) {
      throw this.wrapDuplicate(error);
    }
  }

  private async findOwnedPlate(plateId: string, chatId: number): Promise<CarPlateDocument> {
    if (!ObjectId.isValid(plateId)) throw new CarPlateNotFoundError();
    const plate = await this.repository.getById(plateId);
    if (!plate || plate.chatId !== chatId) throw new CarPlateNotFoundError();
    return plate;
  }

  public async updatePlate(plateId: string, chatId: number, dto: CreateCarPlateDto): Promise<void> {
    await this.findOwnedPlate(plateId, chatId);

    try {
      await this.repository.update(
        plateId,
        {
          plate: dto.plate,
          name: dto.name,
          updatedAt: new Date(),
        },
        chatId,
      );
    } catch (error) {
      throw this.wrapDuplicate(error);
    }
  }

  public async deletePlate(plateId: string, chatId: number): Promise<void> {
    await this.findOwnedPlate(plateId, chatId);
    await this.repository.delete(plateId, chatId);
  }

  private wrapDuplicate(error: unknown): unknown {
    if (error instanceof MongoServerError && error.code === DUPLICATE_KEY_ERROR_CODE) {
      return new DuplicatePlateError();
    }
    return error;
  }
}
