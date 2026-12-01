import type { ReactNode } from 'react';
import { Alert } from '@/components/feedback';
import { SubmitButton } from '@/components/submit-button';
import { getTenantSettings } from '@/lib/api';
import { getPageContext } from '@/lib/context';
import { formatDate } from '@/lib/format';
import type { MessageKey } from '@/lib/i18n';
import { getLocaleContext } from '@/lib/locale';
import { firstParam, type SearchParams } from '@/lib/page-params';
import { loadPageData } from '@/lib/page-data';
import { hasPermission } from '@/lib/permissions';
import { updateSettingsAction } from '../actions';

const ERROR_KEYS: Record<string, MessageKey> = {
  invalid: 'settings.error.invalid',
  forbidden: 'settings.error.forbidden',
  unavailable: 'settings.error.unavailable',
  failed: 'settings.error.failed',
};

const TIMEZONES = [
  'UTC',
  'Europe/Madrid',
  'Europe/London',
  'America/New_York',
  'America/Mexico_City',
  'America/Bogota',
  'America/Sao_Paulo',
  'Asia/Tokyo',
  'Asia/Singapore',
  'Australia/Sydney',
];

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: SearchParams;
}): Promise<ReactNode> {
  const [{ context, host, token }, { locale, t }] = await Promise.all([
    getPageContext(),
    getLocaleContext(),
  ]);
  const canUpdate = hasPermission({ permissions: context.permissions }, 'organization:update');
  const settingsLoad = await loadPageData(getTenantSettings(token, host));
  const settings = settingsLoad.status === 'ok' ? settingsLoad.data : null;
  const error = await firstParam(searchParams, 'error');
  const errorKey = error ? ERROR_KEYS[error] : undefined;
  const ok = await firstParam(searchParams, 'ok');

  return (
    <div className="stack">
      <div className="page-header">
        <div>
          <p className="eyebrow">{t('settings.eyebrow')}</p>
          <h1>{t('settings.title')}</h1>
          <p className="lede">{t('settings.lede', { organization: context.organization.name })}</p>
        </div>
      </div>

      {ok === 'saved' ? (
        <Alert tone="success" title={t('settings.okTitle')}>
          {t('settings.okBody')}
        </Alert>
      ) : null}
      {error ? (
        <Alert tone="error" title={t('settings.errorTitle')}>
          {errorKey ? t(errorKey) : t('common.unexpectedError')}
        </Alert>
      ) : null}

      {!settings ? (
        <Alert tone="info" title={t('settings.readOnlyTitle')}>
          {t('settings.readOnlyBody')}
        </Alert>
      ) : !canUpdate ? (
        <>
          <Alert tone="info" title={t('settings.readOnlyTitle')}>
            {t('settings.readOnlyBody')}
          </Alert>
          <section className="card" aria-label={t('settings.title')}>
            <p className="muted small">
              {t('settings.localeLabel')}: <span className="mono">{settings.locale}</span>
            </p>
            <p className="muted small">
              {t('settings.timezoneLabel')}: <span className="mono">{settings.timezone}</span>
            </p>
            <p className="muted small">
              {t('settings.displayNameLabel')}: {settings.displayName ?? '—'}
            </p>
            <p className="muted small">
              {t('settings.primaryColorLabel')}:{' '}
              <span className="mono">{settings.primaryColor ?? '—'}</span>
            </p>
            <p className="muted small">
              {t('settings.logoUrlLabel')}: {settings.logoUrl ?? '—'}
            </p>
          </section>
        </>
      ) : (
        <section className="card" aria-labelledby="tenant-settings-form">
          <h2 id="tenant-settings-form">{t('settings.title')}</h2>
          {settings.updatedAt ? (
            <p className="muted small">
              {t('settings.updatedAt')}: {formatDate(settings.updatedAt, locale)}
            </p>
          ) : (
            <p className="muted small">{t('settings.defaultsNote')}</p>
          )}
          <form action={updateSettingsAction} className="form-grid">
            <div className="field">
              <label htmlFor="settings-display-name">{t('settings.displayNameLabel')}</label>
              <input
                id="settings-display-name"
                name="displayName"
                maxLength={120}
                autoComplete="organization"
                defaultValue={settings.displayName ?? ''}
                aria-describedby="settings-display-name-hint"
              />
              <span id="settings-display-name-hint" className="field-hint">
                {t('settings.displayNameHint')}
              </span>
            </div>
            <div className="field">
              <label htmlFor="settings-locale">{t('settings.localeLabel')}</label>
              <select id="settings-locale" name="locale" defaultValue={settings.locale}>
                <option value="en">English (en)</option>
                <option value="es">Español (es)</option>
              </select>
              <span className="field-hint">{t('settings.localeHint')}</span>
            </div>
            <div className="field">
              <label htmlFor="settings-timezone">{t('settings.timezoneLabel')}</label>
              <input
                id="settings-timezone"
                name="timezone"
                required
                maxLength={64}
                list="settings-timezones"
                defaultValue={settings.timezone}
                aria-describedby="settings-timezone-hint"
              />
              <datalist id="settings-timezones">
                {TIMEZONES.map((timezone) => (
                  <option key={timezone} value={timezone} />
                ))}
              </datalist>
              <span id="settings-timezone-hint" className="field-hint">
                {t('settings.timezoneHint')}
              </span>
            </div>
            <div className="field">
              <label htmlFor="settings-primary-color">{t('settings.primaryColorLabel')}</label>
              <input
                id="settings-primary-color"
                name="primaryColor"
                maxLength={7}
                pattern="#[0-9a-fA-F]{6}"
                placeholder="#2563eb"
                defaultValue={settings.primaryColor ?? ''}
                aria-describedby="settings-primary-color-hint"
              />
              <span id="settings-primary-color-hint" className="field-hint">
                {t('settings.primaryColorHint')}
              </span>
            </div>
            <div className="field">
              <label htmlFor="settings-logo-url">{t('settings.logoUrlLabel')}</label>
              <input
                id="settings-logo-url"
                name="logoUrl"
                type="url"
                maxLength={2048}
                placeholder="https://cdn.example.com/logo.svg"
                defaultValue={settings.logoUrl ?? ''}
                aria-describedby="settings-logo-url-hint"
              />
              <span id="settings-logo-url-hint" className="field-hint">
                {t('settings.logoUrlHint')}
              </span>
            </div>
            <SubmitButton pendingLabel={t('settings.saving')}>{t('settings.save')}</SubmitButton>
          </form>
          <p className="muted small section">{t('settings.scopeNote')}</p>
        </section>
      )}
    </div>
  );
}
