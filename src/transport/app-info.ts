import type { ServiceContainer } from '../core/services/index';

/** What a device shows before anyone has logged in. */
export async function appInfo(services: ServiceContainer): Promise<{ version: string; isFirstLaunch: boolean; businessName: string }> {
  const { version } = require('../../package.json') as { version: string };
  return {
    version, isFirstLaunch: await services.auth.isFirstLaunch(),
    businessName: (await services.settings.get('business_name')) ?? '',
  };
}
