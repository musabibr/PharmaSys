import * as fs from 'fs';
import * as path from 'path';
import { createRepositories, type Repositories } from '../repositories/sql/index';
import { MigrationRepository } from '../repositories/sql/migration.repository';
import { ServiceContainer }    from '../services/index';
import { EventBus }            from '../events/event-bus';
import { createPracticeData }  from './practice-data';
import { assertPracticeData, isStillGood, type Made, type PracticeFiles } from './practice-files';

export interface PracticeRoom {
  repos: Repositories;
  services: ServiceContainer;
  bus: EventBus;
  /** Everything in it was made just now, so what the screens kept belongs to something else. */
  isNew: boolean;
}

async function open({ data, database }: PracticeFiles): Promise<Omit<PracticeRoom, 'isNew'>> {
  fs.mkdirSync(data, { recursive: true });
  const repos = createRepositories(database, data);
  try {
    await new MigrationRepository(repos.base, data).initialise(false, false);
  } catch (err) {
    repos.base.close();
    throw err;
  }
  const bus = new EventBus();
  return { repos, bus, services: new ServiceContainer(repos, bus, data) };
}

/** The invented pharmacy as it was left today, or else a new one. `anew`: a new one in any case. */
export async function openPractice(files: PracticeFiles, now: Made, anew = false): Promise<PracticeRoom> {
  assertPracticeData(files.data);
  let made: unknown = null;
  try { made = JSON.parse(fs.readFileSync(files.made, 'utf-8')); } catch { /* never finished */ }
  if (!anew && isStillGood(made, now)) {
    try {
      return { ...await open(files), isNew: false };
    } catch (err) {
      console.error('[Practice] The data can not be read and is made anew:', err);
    }
  }
  fs.rmSync(files.data, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  const room = await open(files);
  try {
    await createPracticeData(room.repos, room.services, now.language);
  } catch (err) {
    room.repos.base.close();
    throw err;
  }
  fs.writeFileSync(path.join(files.made), JSON.stringify(now));
  return { ...room, isNew: true };
}
