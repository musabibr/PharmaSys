import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';
import { Loader2, Server, Link2, Search, RefreshCw } from 'lucide-react';
import { NO_ADDRESS, ServerAddressFields, ServerList, useSaveDevice, useServerSearch } from './device-connection';

function Choice({ icon, title, about, disabled, onClick }: {
  icon: ReactNode; title: string; about: string; disabled: boolean; onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="flex items-start gap-4 rounded-xl border-2 border-border bg-card p-6 text-start transition-colors hover:border-primary hover:bg-primary/5 disabled:opacity-50"
    >
      {icon}
      <div className="flex-1">
        <h2 className="text-lg font-semibold">{title}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{about}</p>
      </div>
    </button>
  );
}

/** The first start: is this the main device, or does it connect to one? After saving, the app opens its window anew. */
export function DeviceSetupWizard() {
  const { t } = useTranslation();
  const [step, setStep] = useState<'choose' | 'search' | 'by-hand'>('choose');
  const [address, setAddress] = useState(NO_ADDRESS);
  const { servers, searching, search } = useServerSearch();
  const { saving, save } = useSaveDevice();

  // If the search fails, the address can still be entered by hand.
  const startSearch = () => { search().catch(() => {}); };

  if (step === 'choose') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-4">
        <div className="w-full max-w-lg space-y-6">
          <div className="text-center">
            <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-emerald-500/10">
              <span className="text-3xl font-bold text-emerald-500">P</span>
            </div>
            <h1 className="text-2xl font-bold">{t('How will you use this device?')}</h1>
            <p className="mt-2 text-sm text-muted-foreground">
              {t('Choose how this device operates in your pharmacy network')}
            </p>
          </div>

          <div className="grid gap-4">
            <Choice
              icon={<div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-emerald-500/10"><Server className="h-6 w-6 text-emerald-500" /></div>}
              title={t('Main Device')}
              about={t('This device stores all data. Other devices connect to it.')}
              disabled={saving}
              onClick={() => save('server')}
            />
            <Choice
              icon={<div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-blue-500/10"><Link2 className="h-6 w-6 text-blue-500" /></div>}
              title={t('Connect to Another Device')}
              about={t('This device connects to a main device on your network.')}
              disabled={saving}
              onClick={() => { setStep('search'); startSearch(); }}
            />
          </div>

          {saving && (
            <div className="flex justify-center">
              <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
            </div>
          )}
        </div>
      </div>
    );
  }

  if (step === 'search') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-4">
        <Card className="w-full max-w-md">
          <CardHeader className="text-center">
            <div className="mx-auto mb-2 flex h-14 w-14 items-center justify-center rounded-full bg-blue-500/10">
              <Search className="h-8 w-8 text-blue-500" />
            </div>
            <CardTitle className="text-xl">
              {searching
                ? t('Searching for PharmaSys servers on your network...')
                : servers?.length ? t('PharmaSys Server found') : t('No servers found on your network')}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {searching && (
              <div className="flex justify-center py-6">
                <Loader2 className="h-8 w-8 animate-spin text-blue-500" />
              </div>
            )}

            {!searching && (servers?.length ? (
              <ServerList servers={servers} disabled={saving} onPick={(found) => save('client', found)} />
            ) : (
              <div className="space-y-4">
                <p className="text-center text-sm text-muted-foreground">
                  {t('Make sure the main device is running and connected to the same network.')}
                </p>
                <div className="flex gap-2">
                  <Button variant="outline" className="flex-1" onClick={startSearch}>
                    <RefreshCw className="me-2 h-4 w-4" />
                    {t('Try Again')}
                  </Button>
                  <Button variant="outline" className="flex-1" onClick={() => setStep('by-hand')}>
                    {t('Enter IP Address Manually')}
                  </Button>
                </div>
              </div>
            ))}

            {saving && (
              <div className="flex justify-center">
                <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
              </div>
            )}

            <Separator />

            <Button variant="ghost" className="w-full" onClick={() => setStep('choose')}>
              {t('Back')}
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-4">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>{t('Enter IP Address Manually')}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <ServerAddressFields address={address} onChange={setAddress} />

          <Separator />

          <div className="flex gap-2">
            <Button variant="outline" className="flex-1" onClick={() => setStep('search')}>
              {t('Back')}
            </Button>
            <Button className="flex-1" onClick={() => save('client', address)} disabled={saving || !address.host.trim()}>
              {saving && <Loader2 className="me-2 h-4 w-4 animate-spin" />}
              {t('Connect')}
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
