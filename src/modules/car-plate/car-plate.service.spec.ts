import { describe, expect, it, vi } from 'vitest';
import { ObjectId } from 'mongodb';
import type { CarPlateRepository } from './car-plate.repository';
import type { CarPlateDocument } from './car-plate.types';
import { CarPlateService, filterPlates } from './car-plate.service';

function plate(chatId: number, number = 'А123ВС77', name = 'Test'): CarPlateDocument {
  return {
    _id: new ObjectId(),
    chatId,
    plate: number,
    name,
    format: 'ru',
    createdAt: new Date(),
    createdBy: 111,
    creatorFirstName: 'Test',
  };
}

const searchService = (plates: CarPlateDocument[]) => {
  const repository = { getByChat: vi.fn().mockResolvedValue(plates) };
  const service = new CarPlateService(repository as unknown as CarPlateRepository);
  return { repository, service };
};

describe('владение автомобильными номерами', () => {
  it('не удаляет номер другого чата', async () => {
    const repository = {
      getById: vi.fn().mockResolvedValue(plate(-100)),
      delete: vi.fn(),
    };
    const service = new CarPlateService(repository as unknown as CarPlateRepository);
    const id = new ObjectId().toString();

    await expect(service.deletePlate(id, -200)).rejects.toThrow('Номер не найден');
    expect(repository.delete).not.toHaveBeenCalled();
  });

  it('передаёт chatId в scoped-удаление собственного номера', async () => {
    const repository = {
      getById: vi.fn().mockResolvedValue(plate(-100)),
      delete: vi.fn().mockResolvedValue(undefined),
    };
    const service = new CarPlateService(repository as unknown as CarPlateRepository);
    const id = new ObjectId().toString();

    await service.deletePlate(id, -100);

    expect(repository.delete).toHaveBeenCalledWith(id, -100);
  });
});

describe('поиск номеров как в Mini App', () => {
  const plates = [
    plate(-100, 'М777ММ77', 'Витя'),
    plate(-100, 'А123ВС777', 'Саня Директор'),
    plate(-100, 'В001ВВ50', 'Водила'),
  ];

  it('пустой запрос — все номера текущего чата', async () => {
    const { repository, service } = searchService(plates);

    const result = await service.searchPlates(-100, '   ');

    expect(repository.getByChat).toHaveBeenCalledWith(-100);
    expect(result).toEqual({ plates, total: 3 });
  });

  it('часть номера — с приведением латиницы-двойников и разделителей', () => {
    expect(filterPlates(plates, '777').map((item) => item.plate)).toEqual([
      'М777ММ77',
      'А123ВС777',
    ]);
    expect(filterPlates(plates, 'm 777 mm').map((item) => item.plate)).toEqual(['М777ММ77']);
    expect(filterPlates(plates, 'а123вс777').map((item) => item.plate)).toEqual(['А123ВС777']);
  });

  it('часть имени без учёта регистра', () => {
    expect(filterPlates(plates, 'водила').map((item) => item.name)).toEqual(['Водила']);
    expect(filterPlates(plates, 'ДИРЕКТОР').map((item) => item.name)).toEqual(['Саня Директор']);
  });

  it('запрос из одних разделителей не подходит под все номера', () => {
    expect(filterPlates(plates, '...')).toEqual([]);
  });

  it('ничего не найдено — вместе с общим числом номеров чата', async () => {
    const { service } = searchService(plates);

    expect(await service.searchPlates(-100, 'з999зз')).toEqual({ plates: [], total: 3 });
  });

  it('в чате без номеров — ноль', async () => {
    const { service } = searchService([]);

    expect(await service.searchPlates(-100, '')).toEqual({ plates: [], total: 0 });
  });
});
