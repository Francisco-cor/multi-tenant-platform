/**
 * UI message catalog and locale resolution.
 *
 * Pure module: no Next.js imports, so middleware, server components and unit
 * tests can share it. English is the canonical catalog; Spanish must declare
 * every key, which the `Record<MessageKey, string>` type enforces at build
 * time.
 */

export const ALL_LOCALES = ['en', 'es'] as const;
export type Locale = (typeof ALL_LOCALES)[number];

export const FALLBACK_LOCALE: Locale = 'en';

const en = {
  'meta.description':
    'Multi-tenant SaaS platform: organizations, members, orders, inventory, files and audit.',
  'meta.socialDescription': 'Multi-tenant operations with per-organization isolation.',

  'shell.skipToContent': 'Skip to main content',
  'shell.primaryNavigation': 'Primary navigation',
  'shell.nav.dashboard': 'Dashboard',
  'shell.nav.branches': 'Branches',
  'shell.nav.orders': 'Orders',
  'shell.nav.inventory': 'Inventory',
  'shell.nav.files': 'Files',
  'shell.nav.members': 'Members',
  'shell.organization': 'Organization',
  'shell.switch': 'Switch',
  'shell.session': 'Signed in:',
  'shell.logout': 'Sign out',
  'shell.footer': '{host} · {organization} · Permissions are checked by the API on every request.',
  'shell.language': 'Language',
  'shell.language.en': 'English',
  'shell.language.es': 'Español',

  'login.title': 'Sign in',
  'login.heading': 'Sign in to {tenant}',
  'login.description':
    'Organization {slug}. The session is stored in an HttpOnly cookie on this domain; the browser never receives the API token.',
  'login.errorTitle': 'Sign-in failed',
  'login.unexpectedError': 'An unexpected error occurred.',
  'login.error.session_expired': 'Your session expired. Sign in again.',
  'login.error.not_member': 'Your user does not belong to this organization.',
  'login.error.dev_login_disabled': 'Development access is disabled in this environment.',
  'login.error.csrf': 'The request did not come from the application form.',
  'login.error.tenant_required': 'The address does not include a valid organization.',
  'login.error.tenant_invalid': 'The requested organization is not valid.',
  'login.error.switch_forbidden': 'You do not belong to that organization.',
  'login.error.switch_failed': 'The organization could not be switched. Try again.',
  'login.error.user_required': 'Enter a user to continue.',
  'login.error.login_failed': 'Sign-in failed. Check the user and try again.',
  'login.error.oidc_unavailable': 'The identity provider is not configured in this environment.',
  'login.error.oidc_failed': 'The identity provider did not complete sign-in.',
  'login.sso': 'Continue with SSO (OIDC)',
  'login.devDivider': 'or development access',
  'login.devUser': 'Development user',
  'login.devHint': 'Only available with ALLOW_DEV_LOGIN=1 outside production.',
  'login.submit': 'Sign in',
  'login.pending': 'Signing in…',
  'login.devDisabled': 'Development access is disabled. Use the configured identity provider.',
  'login.notYourOrganization':
    'Not your organization? Check the subdomain: each organization uses its own host.',

  'invitations.title': 'Invitation',
  'invitations.heading': 'Join {tenant}',
  'invitations.signedInAs': 'You are signed in as {email}.',
  'invitations.description':
    'Accepting adds you to this organization with the role chosen by the person who invited you.',
  'invitations.securityNote':
    'The invitation is single-use and expires. The API checks that the signed-in email matches the invitation.',
  'invitations.accept': 'Accept invitation',
  'invitations.accepting': 'Accepting…',
  'invitations.wrongAccount': 'Not you? Sign out and use the invited address.',
  'invitations.signInRequired':
    'Sign in with the email address that received this invitation to accept it.',
  'invitations.signIn': 'Sign in to accept',
  'invitations.devSignIn': 'Sign in for development',
  'invitations.errorTitle': 'Invitation not accepted',
  'invitations.error.invalid':
    'This invitation is invalid, already used or expired. Ask an administrator for a new one.',
  'invitations.error.email_mismatch':
    'This invitation belongs to a different email address. Sign in with the invited address.',
  'invitations.error.verified_required':
    'Verify your email address before accepting the invitation.',
  'invitations.error.unavailable': 'The API is unavailable right now. Try again.',
  'invitations.error.failed': 'The invitation could not be accepted. Try again.',
  'invitations.acceptedTitle': 'Invitation accepted',
  'invitations.acceptedBody': 'You are now a member of {tenant}.',
  'invitations.openDashboard': 'Open dashboard',

  'notFound.eyebrow': 'Error 404',
  'notFound.pageTitle': 'Page not found',
  'notFound.pageBody':
    'The page you are looking for does not exist or is no longer available for this organization.',
  'notFound.checkAddress': 'Check the address or return to your organization start page.',
  'notFound.organizationTitle': 'Organization not found',
  'notFound.reason.missing_tenant':
    'The address does not include an organization. Use your team subdomain.',
  'notFound.reason.malformed_host': 'The domain does not match any organization on the platform.',
  'notFound.reason.reserved_tenant': 'That subdomain is reserved by the platform.',
  'notFound.backHome': 'Back to start',
} as const;

export type MessageKey = keyof typeof en;

const es: Record<MessageKey, string> = {
  'meta.description':
    'Plataforma SaaS multi-tenant: organizaciones, miembros, pedidos, inventario, archivos y auditoría.',
  'meta.socialDescription': 'Operaciones multi-tenant con aislamiento por organización.',

  'shell.skipToContent': 'Saltar al contenido principal',
  'shell.primaryNavigation': 'Navegación principal',
  'shell.nav.dashboard': 'Panel',
  'shell.nav.branches': 'Sucursales',
  'shell.nav.orders': 'Pedidos',
  'shell.nav.inventory': 'Inventario',
  'shell.nav.files': 'Archivos',
  'shell.nav.members': 'Miembros',
  'shell.organization': 'Organización',
  'shell.switch': 'Cambiar',
  'shell.session': 'Sesión:',
  'shell.logout': 'Cerrar sesión',
  'shell.footer':
    '{host} · {organization} · Los permisos se verifican en la API en cada solicitud.',
  'shell.language': 'Idioma',
  'shell.language.en': 'English',
  'shell.language.es': 'Español',

  'login.title': 'Iniciar sesión',
  'login.heading': 'Entrar en {tenant}',
  'login.description':
    'Organización {slug}. La sesión se guarda en una cookie HttpOnly en este dominio; el navegador nunca recibe el token de la API.',
  'login.errorTitle': 'No se pudo iniciar sesión',
  'login.unexpectedError': 'Se produjo un error inesperado.',
  'login.error.session_expired': 'Tu sesión caducó. Vuelve a iniciar sesión.',
  'login.error.not_member': 'Tu usuario no pertenece a esta organización.',
  'login.error.dev_login_disabled': 'El acceso de desarrollo está desactivado en este entorno.',
  'login.error.csrf': 'La solicitud no procedía del formulario de la aplicación.',
  'login.error.tenant_required': 'La dirección no incluye una organización válida.',
  'login.error.tenant_invalid': 'La organización solicitada no es válida.',
  'login.error.switch_forbidden': 'No perteneces a esa organización.',
  'login.error.switch_failed': 'No se pudo cambiar de organización. Inténtalo de nuevo.',
  'login.error.user_required': 'Indica un usuario para continuar.',
  'login.error.login_failed': 'No se pudo iniciar sesión. Revisa el usuario e inténtalo de nuevo.',
  'login.error.oidc_unavailable': 'El proveedor de identidad no está configurado en este entorno.',
  'login.error.oidc_failed': 'El proveedor de identidad no completó el inicio de sesión.',
  'login.sso': 'Continuar con SSO (OIDC)',
  'login.devDivider': 'o acceso de desarrollo',
  'login.devUser': 'Usuario de desarrollo',
  'login.devHint': 'Solo disponible con ALLOW_DEV_LOGIN=1 fuera de producción.',
  'login.submit': 'Entrar',
  'login.pending': 'Entrando…',
  'login.devDisabled':
    'El acceso de desarrollo está desactivado. Usa el proveedor de identidad configurado.',
  'login.notYourOrganization':
    '¿No es tu organización? Comprueba el subdominio: cada organización usa su propio host.',

  'invitations.title': 'Invitación',
  'invitations.heading': 'Te han invitado a {tenant}',
  'invitations.signedInAs': 'Has iniciado sesión como {email}.',
  'invitations.description':
    'Al aceptar, pasarás a formar parte de esta organización con el rol que eligió quien te invitó.',
  'invitations.securityNote':
    'La invitación es de un solo uso y caduca. La API comprueba que el correo de la sesión coincide con el de la invitación.',
  'invitations.accept': 'Aceptar invitación',
  'invitations.accepting': 'Aceptando…',
  'invitations.wrongAccount': '¿No eres tú? Cierra la sesión y usa la dirección invitada.',
  'invitations.signInRequired':
    'Inicia sesión con la dirección de correo que recibió la invitación para aceptarla.',
  'invitations.signIn': 'Iniciar sesión para aceptar',
  'invitations.devSignIn': 'Iniciar sesión en desarrollo',
  'invitations.errorTitle': 'No se pudo aceptar la invitación',
  'invitations.error.invalid':
    'La invitación no es válida, ya se usó o ha caducado. Pide una nueva a un administrador.',
  'invitations.error.email_mismatch':
    'La invitación pertenece a otra dirección de correo. Inicia sesión con la dirección invitada.',
  'invitations.error.verified_required':
    'Verifica tu dirección de correo antes de aceptar la invitación.',
  'invitations.error.unavailable': 'La API no está disponible en este momento. Inténtalo de nuevo.',
  'invitations.error.failed': 'No se pudo aceptar la invitación. Inténtalo de nuevo.',
  'invitations.acceptedTitle': 'Invitación aceptada',
  'invitations.acceptedBody': 'Ya formas parte de {tenant}.',
  'invitations.openDashboard': 'Abrir el panel',

  'notFound.eyebrow': 'Error 404',
  'notFound.pageTitle': 'Página no encontrada',
  'notFound.pageBody':
    'La página que buscas no existe o ya no está disponible para esta organización.',
  'notFound.checkAddress':
    'Comprueba la dirección o vuelve a la página principal de tu organización.',
  'notFound.organizationTitle': 'Organización no encontrada',
  'notFound.reason.missing_tenant':
    'La dirección no incluye una organización. Usa el subdominio de tu equipo.',
  'notFound.reason.malformed_host':
    'El dominio no corresponde a ninguna organización de la plataforma.',
  'notFound.reason.reserved_tenant': 'Ese subdominio está reservado por la plataforma.',
  'notFound.backHome': 'Volver al inicio',
};

const catalogs: Record<Locale, Record<MessageKey, string>> = { en, es };

export type Translator = (
  key: MessageKey,
  vars?: Readonly<Record<string, string | number>>,
) => string;

export function isLocale(value: string | null | undefined): value is Locale {
  return value === 'en' || value === 'es';
}

export function interpolate(
  template: string,
  vars?: Readonly<Record<string, string | number>>,
): string {
  if (!vars) return template;
  return template.replace(/\{([a-z][a-z0-9_]*)\}/giu, (match, name: string) => {
    const value = vars[name];
    return value === undefined ? match : String(value);
  });
}

export function createTranslator(locale: Locale): Translator {
  const catalog = catalogs[locale];
  return (key, vars) => interpolate(catalog[key] ?? catalogs[FALLBACK_LOCALE][key] ?? key, vars);
}

/**
 * Picks the first supported locale from an `Accept-Language` header, honouring
 * q-values. Region variants (`es-MX`) fall back to their base language.
 */
export function preferredLanguages(header: string | null | undefined): string[] {
  if (!header) return [];
  const candidates = header
    .split(',')
    .map((part, index) => {
      const [tagPart, ...parameters] = part.trim().split(';');
      const tag = tagPart?.trim().toLowerCase() ?? '';
      const qParameter = parameters.find((parameter) => parameter.trim().startsWith('q='));
      const parsed = qParameter ? Number(qParameter.split('=')[1]) : 1;
      const quality = Number.isFinite(parsed) ? parsed : 1;
      return { tag, quality, index };
    })
    .filter((candidate) => candidate.tag.length > 0 && candidate.quality > 0)
    .sort((left, right) => right.quality - left.quality || left.index - right.index);
  return candidates.map((candidate) => candidate.tag.split('-')[0] ?? candidate.tag);
}

export interface LocaleResolutionInput {
  cookie?: string | null;
  acceptLanguage?: string | null;
  supported: readonly Locale[];
  fallback: Locale;
}

export function resolveLocale(input: LocaleResolutionInput): Locale {
  const supported = input.supported.length > 0 ? input.supported : [input.fallback];
  if (input.cookie && isLocale(input.cookie) && supported.includes(input.cookie)) {
    return input.cookie;
  }
  for (const language of preferredLanguages(input.acceptLanguage)) {
    if (isLocale(language) && supported.includes(language)) return language;
  }
  return supported.includes(input.fallback) ? input.fallback : (supported[0] as Locale);
}

export function localeLabelKey(locale: Locale): MessageKey {
  return locale === 'es' ? 'shell.language.es' : 'shell.language.en';
}
