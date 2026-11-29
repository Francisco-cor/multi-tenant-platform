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

  'common.unexpectedError': 'An unexpected error occurred.',
  'common.retry': 'Try again',
  'common.backHome': 'Back to start',
  'common.reference': 'Reference:',

  'status.active': 'Active',
  'status.archived': 'Archived',
  'status.suspended': 'Suspended',
  'status.invited': 'Invited',
  'status.removed': 'Removed',
  'status.pending': 'Pending',
  'status.pending_payment': 'Payment pending',
  'status.paid': 'Paid',
  'status.processing': 'Processing',
  'status.completed': 'Completed',
  'status.cancelled': 'Cancelled',
  'status.failed': 'Failed',
  'status.ready': 'Ready',
  'status.expired': 'Expired',
  'status.deleted': 'Deleted',
  'status.draft': 'Draft',

  'loading.context': 'Loading organization context…',

  'dashboard.eyebrow': 'Overview',
  'dashboard.title': 'Hello, {name}',
  'dashboard.lede': 'You are operating in {organization} ({host}).',
  'dashboard.errorTitle': 'The action could not be completed',
  'dashboard.error.switch_forbidden': 'You do not have access to that organization.',
  'dashboard.error.switch_failed': 'The organization could not be switched. Try again.',
  'dashboard.error.tenant_invalid': 'The selected organization is not valid.',
  'dashboard.error.forbidden': 'You do not have permission to view that organization.',
  'dashboard.org': 'Organization',
  'dashboard.orgMeta': 'Identifier {slug} · status {status}',
  'dashboard.role': 'Your role',
  'dashboard.branches': 'Branches',
  'dashboard.viewBranches': 'View branches',
  'dashboard.noBranchAccess': 'No branch access',
  'dashboard.orders': 'Recent orders',
  'dashboard.viewOrders': 'View orders',
  'dashboard.noOrderAccess': 'No order access',
  'dashboard.recentTitle': 'Recent orders',
  'dashboard.all': 'All',
  'dashboard.noOrdersPermissionTitle': 'No permission to view orders',
  'dashboard.noOrdersPermissionBody': 'Your role does not include {permission}.',
  'dashboard.emptyOrdersTitle': 'No orders yet',
  'dashboard.emptyOrdersBody': 'Create the first order from the Orders section.',
  'dashboard.tableCaption': 'Latest {count} orders in the organization.',
  'dashboard.tableAria': 'Recent orders',
  'dashboard.columnOrder': 'Order',
  'dashboard.columnAmount': 'Amount',
  'dashboard.columnStatus': 'Status',
  'dashboard.columnCreated': 'Created',
  'dashboard.permissionsTitle': 'Effective permissions',
  'dashboard.permissionsCount': '{count} capabilities',
  'dashboard.permissionsNote':
    'The interface hides actions you cannot perform; the API rechecks every permission on each request.',
  'dashboard.permissionsAria': 'Effective permissions',
  'dashboard.more': '+{count} more',

  'branches.eyebrow': 'Organization',
  'branches.title': 'Branches',
  'branches.lede': 'Operational locations of {organization}.',
  'branches.okTitle': 'Branch created',
  'branches.okBody': 'The new location is available for orders and inventory.',
  'branches.errorTitle': 'The branch could not be created',
  'branches.error.invalid': 'Check the branch identifier and name.',
  'branches.error.conflict': 'A branch with that identifier already exists.',
  'branches.error.forbidden': 'Your role cannot create branches.',
  'branches.error.unavailable': 'The API is unavailable right now.',
  'branches.noAccessTitle': 'No branch access',
  'branches.noAccessBody': 'Your role does not include {permission}.',
  'branches.listTitle': 'Active branches',
  'branches.total': '{count} total',
  'branches.emptyTitle': 'No branches yet',
  'branches.emptyCreate': 'Create the first one with the form below.',
  'branches.emptyAsk': 'Ask an administrator to create one.',
  'branches.tableAria': 'Branches',
  'branches.caption': 'Organization locations and their status.',
  'branches.columnName': 'Name',
  'branches.columnSlug': 'Identifier',
  'branches.columnDescription': 'Description',
  'branches.columnStatus': 'Status',
  'branches.formTitle': 'New branch',
  'branches.formHint': 'The identifier is used in URLs and cannot be changed later.',
  'branches.nameLabel': 'Name',
  'branches.slugLabel': 'Identifier',
  'branches.slugHint': 'Lowercase letters, numbers and hyphens.',
  'branches.descriptionLabel': 'Description (optional)',
  'branches.submit': 'Create branch',
  'branches.pending': 'Creating…',

  'orders.eyebrow': 'Operations',
  'orders.title': 'Orders',
  'orders.lede': 'Orders for {organization} with payment tracking.',
  'orders.recent': '{count} recent',
  'orders.okTitle': 'Order created',
  'orders.okBody': 'The order was recorded with its payment attempt.',
  'orders.errorTitle': 'The order could not be created',
  'orders.error.invalid_amount': 'The amount must be greater than zero and below one million.',
  'orders.error.invalid_currency': 'The currency must be a three-letter ISO code.',
  'orders.error.invalid_request': 'The form expired. Reload the page and try again.',
  'orders.error.forbidden': 'Your role cannot create orders.',
  'orders.error.conflict': 'The operation conflicts with the current state.',
  'orders.error.unavailable': 'The API is unavailable right now.',
  'orders.noAccessTitle': 'No order access',
  'orders.noAccessBody': 'Your role does not include {permission}.',
  'orders.emptyTitle': 'No orders yet',
  'orders.emptyCreate': 'Create the first one with the form below.',
  'orders.emptyNone': 'No orders in this organization.',
  'orders.tableAria': 'Orders',
  'orders.caption': 'Most recent orders in the organization.',
  'orders.columnOrder': 'Order',
  'orders.columnBranch': 'Branch',
  'orders.columnAmount': 'Amount',
  'orders.columnStatus': 'Status',
  'orders.columnCreated': 'Created',
  'orders.formTitle': 'New order',
  'orders.needsBranch': 'You need a branch before creating orders.',
  'orders.createBranch': 'Create branch',
  'orders.branchLabel': 'Branch',
  'orders.amountLabel': 'Amount',
  'orders.amountHint': 'In currency units (for example 19.99).',
  'orders.currencyLabel': 'Currency',
  'orders.submit': 'Create order',
  'orders.pending': 'Creating…',
  'orders.idempotencyNote':
    'Each form carries a stable idempotency key: retrying the same submission returns the same order and does not duplicate the charge. If you change the amount, branch or currency, a new order is created.',

  'inventory.eyebrow': 'Stock',
  'inventory.title': 'Inventory',
  'inventory.lede': 'Availability by branch and reservations with expiry.',
  'inventory.okTitle': 'Reservation created',
  'inventory.okBody': 'Stock was decremented atomically and the reservation expires automatically.',
  'inventory.errorTitle': 'The reservation could not be created',
  'inventory.error.conflict': 'There is not enough stock for that quantity.',
  'inventory.error.not_found': 'The product or branch no longer exists.',
  'inventory.error.forbidden': 'Your role cannot reserve inventory.',
  'inventory.error.invalid_quantity': 'The quantity must be an integer between 1 and 1000.',
  'inventory.error.unavailable': 'The API is unavailable right now.',
  'inventory.noAccessTitle': 'No inventory access',
  'inventory.noAccessBody': 'Your role does not include {permission}.',
  'inventory.noBranchesTitle': 'No branches',
  'inventory.noBranchesBody': 'Create a branch before checking stock.',
  'inventory.goBranches': 'Go to branches',
  'inventory.stockTitle': 'Stock by branch',
  'inventory.branchLabel': 'Branch',
  'inventory.query': 'Query',
  'inventory.emptyTitle': 'No stock recorded',
  'inventory.emptyBody': 'This branch has no products in stock.',
  'inventory.tableAria': 'Inventory',
  'inventory.caption': 'Products and available units in the selected branch.',
  'inventory.columnSku': 'SKU',
  'inventory.columnProduct': 'Product',
  'inventory.columnAvailable': 'Available',
  'inventory.reserveTitle': 'Reserve stock',
  'inventory.productLabel': 'Product',
  'inventory.quantityLabel': 'Quantity',
  'inventory.submit': 'Reserve',
  'inventory.pending': 'Reserving…',
  'inventory.reserveNote':
    'A reservation decrements stock immediately; if it is not consumed, it expires and is released.',
  'inventory.option': '{sku} — {name} ({count} available)',

  'files.eyebrow': 'Documents',
  'files.title': 'Files',
  'files.lede':
    'Direct upload to object storage with a presigned URL; the API only records metadata and ownership.',
  'files.okTitle': 'File uploaded',
  'files.okBody': 'The object was stored and the record is ready.',
  'files.errorTitle': 'The file could not be uploaded',
  'files.error.csrf': 'The request did not come from the application form.',
  'files.error.file_required': 'Select a file before submitting.',
  'files.error.file_too_large': 'The file exceeds the {max} limit.',
  'files.error.invalid_file': 'The file type or name is not allowed.',
  'files.error.forbidden': 'Your role cannot upload files.',
  'files.error.storage_unavailable':
    'Object storage is unavailable. In local development, start S3Mock with docker compose.',
  'files.error.upload_expired': 'The upload window expired. Try again.',
  'files.error.upload_conflict': 'The file is not in a state that allows finalizing the upload.',
  'files.error.tenant_required': 'The organization context is missing.',
  'files.uploadTitle': 'Upload file',
  'files.fileLabel': 'File',
  'files.fileHint': 'Maximum {max}. PDF, images, text or CSV.',
  'files.submit': 'Upload',
  'files.pending': 'Uploading…',
  'files.listTitle': 'Organization files',
  'files.visible': '{count} visible',
  'files.noAccessTitle': 'No file access',
  'files.noAccessBody': 'Your role does not include {permission}.',
  'files.emptyTitle': 'No files yet',
  'files.emptyUpload': 'Upload the first one with the form above.',
  'files.emptyNone': 'No files.',
  'files.tableAria': 'Files',
  'files.caption': 'File metadata; content lives in object storage.',
  'files.columnFile': 'File',
  'files.columnType': 'Type',
  'files.columnSize': 'Size',
  'files.columnStatus': 'Status',
  'files.columnCreated': 'Created',

  'members.eyebrow': 'Team',
  'members.title': 'Members',
  'members.lede': 'People with access to {organization} and their role.',
  'members.okInvitedTitle': 'Invitation created',
  'members.okInvitedBody': 'The person will receive a link to accept the invitation.',
  'members.okRemovedTitle': 'Member removed',
  'members.okRemovedBody': 'Access to this organization was revoked.',
  'members.errorTitle': 'The action could not be completed',
  'members.error.invalid_email': 'Enter a valid email address.',
  'members.error.conflict': 'That member already exists in the organization.',
  'members.error.forbidden': 'Your role cannot manage members.',
  'members.error.not_found': 'The member no longer exists.',
  'members.error.invalid': 'The request is not valid.',
  'members.error.unavailable': 'The API is unavailable right now.',
  'members.noAccessTitle': 'No member access',
  'members.noAccessBody': 'Your role does not include {permission}.',
  'members.emptyTitle': 'No visible members',
  'members.tableAria': 'Members',
  'members.caption': 'Active and invited members of the organization.',
  'members.columnPerson': 'Person',
  'members.columnEmail': 'Email',
  'members.columnRole': 'Role',
  'members.columnStatus': 'Status',
  'members.columnActions': 'Actions',
  'members.you': '(you)',
  'members.remove': 'Remove',
  'members.removing': 'Removing…',
  'members.inviteTitle': 'Invite member',
  'members.inviteHint': 'The invitation expires in 48 hours. Only owner and admin can invite.',
  'members.emailLabel': 'Email address',
  'members.roleLabel': 'Role',
  'members.inviteSubmit': 'Send invitation',
  'members.inviting': 'Inviting…',

  'error.eyebrow': 'Error',
  'error.forbiddenEyebrow': 'Restricted access',
  'error.forbiddenTitle': 'You do not have access to this organization',
  'error.deniedTitle': 'Access not allowed',
  'error.forbiddenBody':
    'Your user does not belong to this organization or does not have permission for this action. If you think this is a mistake, contact an administrator.',
  'error.title': 'The page could not be loaded',
  'error.body': 'The API did not respond correctly or the operation is unavailable right now.',
  'error.reference': 'Reference:',
  'error.retry': 'Try again',
  'error.backHome': 'Back to start',
  'error.unexpectedEyebrow': 'Unexpected error',
  'error.unexpectedTitle': 'The application could not start',
  'error.unexpectedBody':
    'A rendering failure occurred. Try again; if it persists, check the web service logs.',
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

  'common.unexpectedError': 'Se produjo un error inesperado.',
  'common.retry': 'Reintentar',
  'common.backHome': 'Volver al inicio',
  'common.reference': 'Referencia:',

  'status.active': 'Activo',
  'status.archived': 'Archivado',
  'status.suspended': 'Suspendido',
  'status.invited': 'Invitado',
  'status.removed': 'Eliminado',
  'status.pending': 'Pendiente',
  'status.pending_payment': 'Pago pendiente',
  'status.paid': 'Pagado',
  'status.processing': 'Procesando',
  'status.completed': 'Completado',
  'status.cancelled': 'Cancelado',
  'status.failed': 'Fallido',
  'status.ready': 'Listo',
  'status.expired': 'Caducado',
  'status.deleted': 'Eliminado',
  'status.draft': 'Borrador',

  'loading.context': 'Cargando contexto de la organización…',

  'dashboard.eyebrow': 'Resumen',
  'dashboard.title': 'Hola, {name}',
  'dashboard.lede': 'Estás operando en {organization} ({host}).',
  'dashboard.errorTitle': 'No se pudo completar la acción',
  'dashboard.error.switch_forbidden': 'No tienes acceso a esa organización.',
  'dashboard.error.switch_failed': 'No se pudo cambiar de organización. Inténtalo de nuevo.',
  'dashboard.error.tenant_invalid': 'La organización indicada no es válida.',
  'dashboard.error.forbidden': 'No tienes permisos para ver esa organización.',
  'dashboard.org': 'Organización',
  'dashboard.orgMeta': 'Identificador {slug} · estado {status}',
  'dashboard.role': 'Tu rol',
  'dashboard.branches': 'Sucursales',
  'dashboard.viewBranches': 'Ver sucursales',
  'dashboard.noBranchAccess': 'Sin acceso a sucursales',
  'dashboard.orders': 'Pedidos recientes',
  'dashboard.viewOrders': 'Ver pedidos',
  'dashboard.noOrderAccess': 'Sin acceso a pedidos',
  'dashboard.recentTitle': 'Pedidos recientes',
  'dashboard.all': 'Todos',
  'dashboard.noOrdersPermissionTitle': 'Sin permiso para ver pedidos',
  'dashboard.noOrdersPermissionBody': 'Tu rol no incluye {permission}.',
  'dashboard.emptyOrdersTitle': 'Todavía no hay pedidos',
  'dashboard.emptyOrdersBody': 'Crea el primer pedido desde la sección Pedidos.',
  'dashboard.tableCaption': 'Últimos {count} pedidos de la organización.',
  'dashboard.tableAria': 'Pedidos recientes',
  'dashboard.columnOrder': 'Pedido',
  'dashboard.columnAmount': 'Importe',
  'dashboard.columnStatus': 'Estado',
  'dashboard.columnCreated': 'Creado',
  'dashboard.permissionsTitle': 'Permisos efectivos',
  'dashboard.permissionsCount': '{count} capacidades',
  'dashboard.permissionsNote':
    'La interfaz oculta las acciones que no puedes realizar; la API vuelve a comprobar cada permiso al recibir la solicitud.',
  'dashboard.permissionsAria': 'Permisos efectivos',
  'dashboard.more': '+{count} más',

  'branches.eyebrow': 'Organización',
  'branches.title': 'Sucursales',
  'branches.lede': 'Ubicaciones operativas de {organization}.',
  'branches.okTitle': 'Sucursal creada',
  'branches.okBody': 'La nueva ubicación ya está disponible para pedidos e inventario.',
  'branches.errorTitle': 'No se pudo crear la sucursal',
  'branches.error.invalid': 'Revisa el identificador y el nombre de la sucursal.',
  'branches.error.conflict': 'Ya existe una sucursal con ese identificador.',
  'branches.error.forbidden': 'Tu rol no permite crear sucursales.',
  'branches.error.unavailable': 'La API no está disponible en este momento.',
  'branches.noAccessTitle': 'Sin acceso a sucursales',
  'branches.noAccessBody': 'Tu rol no incluye {permission}.',
  'branches.listTitle': 'Sucursales activas',
  'branches.total': '{count} en total',
  'branches.emptyTitle': 'No hay sucursales todavía',
  'branches.emptyCreate': 'Crea la primera con el formulario inferior.',
  'branches.emptyAsk': 'Pide a un administrador que cree una.',
  'branches.tableAria': 'Sucursales',
  'branches.caption': 'Ubicaciones de la organización y su estado.',
  'branches.columnName': 'Nombre',
  'branches.columnSlug': 'Identificador',
  'branches.columnDescription': 'Descripción',
  'branches.columnStatus': 'Estado',
  'branches.formTitle': 'Nueva sucursal',
  'branches.formHint': 'El identificador se usa en URLs y no se puede cambiar después.',
  'branches.nameLabel': 'Nombre',
  'branches.slugLabel': 'Identificador',
  'branches.slugHint': 'Minúsculas, números y guiones.',
  'branches.descriptionLabel': 'Descripción (opcional)',
  'branches.submit': 'Crear sucursal',
  'branches.pending': 'Creando…',

  'orders.eyebrow': 'Operaciones',
  'orders.title': 'Pedidos',
  'orders.lede': 'Pedidos de {organization} con seguimiento de pago.',
  'orders.recent': '{count} recientes',
  'orders.okTitle': 'Pedido creado',
  'orders.okBody': 'El pedido se registró con su intento de pago asociado.',
  'orders.errorTitle': 'No se pudo crear el pedido',
  'orders.error.invalid_amount': 'El importe debe ser mayor que cero y menor que un millón.',
  'orders.error.invalid_currency': 'La moneda debe ser un código ISO de tres letras.',
  'orders.error.invalid_request': 'El formulario caducó. Recarga la página e inténtalo de nuevo.',
  'orders.error.forbidden': 'Tu rol no permite crear pedidos.',
  'orders.error.conflict': 'La operación entra en conflicto con el estado actual.',
  'orders.error.unavailable': 'La API no está disponible en este momento.',
  'orders.noAccessTitle': 'Sin acceso a pedidos',
  'orders.noAccessBody': 'Tu rol no incluye {permission}.',
  'orders.emptyTitle': 'Todavía no hay pedidos',
  'orders.emptyCreate': 'Crea el primero con el formulario inferior.',
  'orders.emptyNone': 'Sin pedidos en esta organización.',
  'orders.tableAria': 'Pedidos',
  'orders.caption': 'Pedidos más recientes de la organización.',
  'orders.columnOrder': 'Pedido',
  'orders.columnBranch': 'Sucursal',
  'orders.columnAmount': 'Importe',
  'orders.columnStatus': 'Estado',
  'orders.columnCreated': 'Creado',
  'orders.formTitle': 'Nuevo pedido',
  'orders.needsBranch': 'Necesitas una sucursal antes de crear pedidos.',
  'orders.createBranch': 'Crear sucursal',
  'orders.branchLabel': 'Sucursal',
  'orders.amountLabel': 'Importe',
  'orders.amountHint': 'En unidades de la moneda (p. ej. 19,99).',
  'orders.currencyLabel': 'Moneda',
  'orders.submit': 'Crear pedido',
  'orders.pending': 'Creando…',
  'orders.idempotencyNote':
    'Cada formulario lleva una clave de idempotencia estable: reintentar el mismo envío devuelve el mismo pedido y no duplica el cobro. Si cambias el importe, la sucursal o la moneda, se crea un pedido nuevo.',

  'inventory.eyebrow': 'Stock',
  'inventory.title': 'Inventario',
  'inventory.lede': 'Disponibilidad por sucursal y reservas con expiración.',
  'inventory.okTitle': 'Reserva creada',
  'inventory.okBody': 'El stock se descontó de forma atómica y la reserva caduca automáticamente.',
  'inventory.errorTitle': 'No se pudo reservar',
  'inventory.error.conflict': 'No hay stock suficiente para esa cantidad.',
  'inventory.error.not_found': 'El producto o la sucursal ya no existe.',
  'inventory.error.forbidden': 'Tu rol no permite reservar inventario.',
  'inventory.error.invalid_quantity': 'La cantidad debe ser un entero entre 1 y 1000.',
  'inventory.error.unavailable': 'La API no está disponible en este momento.',
  'inventory.noAccessTitle': 'Sin acceso a inventario',
  'inventory.noAccessBody': 'Tu rol no incluye {permission}.',
  'inventory.noBranchesTitle': 'No hay sucursales',
  'inventory.noBranchesBody': 'Crea una sucursal antes de consultar stock.',
  'inventory.goBranches': 'Ir a sucursales',
  'inventory.stockTitle': 'Stock por sucursal',
  'inventory.branchLabel': 'Sucursal',
  'inventory.query': 'Consultar',
  'inventory.emptyTitle': 'Sin stock registrado',
  'inventory.emptyBody': 'Esta sucursal no tiene productos con existencias.',
  'inventory.tableAria': 'Inventario',
  'inventory.caption': 'Productos y unidades disponibles en la sucursal seleccionada.',
  'inventory.columnSku': 'SKU',
  'inventory.columnProduct': 'Producto',
  'inventory.columnAvailable': 'Disponible',
  'inventory.reserveTitle': 'Reservar stock',
  'inventory.productLabel': 'Producto',
  'inventory.quantityLabel': 'Cantidad',
  'inventory.submit': 'Reservar',
  'inventory.pending': 'Reservando…',
  'inventory.reserveNote':
    'Una reserva descuenta stock inmediatamente; si no se consume, caduca y se libera.',
  'inventory.option': '{sku} — {name} ({count} disponibles)',

  'files.eyebrow': 'Documentos',
  'files.title': 'Archivos',
  'files.lede':
    'Subida directa a almacenamiento de objetos con URL prefirmada; la API solo registra metadatos y pertenencia.',
  'files.okTitle': 'Archivo subido',
  'files.okBody': 'El objeto se almacenó y el registro quedó en estado listo.',
  'files.errorTitle': 'No se pudo subir el archivo',
  'files.error.csrf': 'La solicitud no procedía del formulario de la aplicación.',
  'files.error.file_required': 'Selecciona un archivo antes de enviarlo.',
  'files.error.file_too_large': 'El archivo supera el máximo de {max}.',
  'files.error.invalid_file': 'El tipo o el nombre del archivo no está permitido.',
  'files.error.forbidden': 'Tu rol no permite subir archivos.',
  'files.error.storage_unavailable':
    'El almacenamiento de objetos no está disponible. En local, inicia S3Mock con docker compose.',
  'files.error.upload_expired': 'La ventana de subida caducó. Vuelve a intentarlo.',
  'files.error.upload_conflict': 'El archivo no está en un estado que permita finalizar la subida.',
  'files.error.tenant_required': 'Falta el contexto de organización.',
  'files.uploadTitle': 'Subir archivo',
  'files.fileLabel': 'Archivo',
  'files.fileHint': 'Máximo {max}. PDF, imágenes, texto o CSV.',
  'files.submit': 'Subir',
  'files.pending': 'Subiendo…',
  'files.listTitle': 'Archivos de la organización',
  'files.visible': '{count} visibles',
  'files.noAccessTitle': 'Sin acceso a archivos',
  'files.noAccessBody': 'Tu rol no incluye {permission}.',
  'files.emptyTitle': 'Todavía no hay archivos',
  'files.emptyUpload': 'Sube el primero con el formulario superior.',
  'files.emptyNone': 'Sin archivos.',
  'files.tableAria': 'Archivos',
  'files.caption': 'Metadatos de archivos; el contenido vive en el almacén de objetos.',
  'files.columnFile': 'Archivo',
  'files.columnType': 'Tipo',
  'files.columnSize': 'Tamaño',
  'files.columnStatus': 'Estado',
  'files.columnCreated': 'Creado',

  'members.eyebrow': 'Equipo',
  'members.title': 'Miembros',
  'members.lede': 'Personas con acceso a {organization} y su rol.',
  'members.okInvitedTitle': 'Invitación creada',
  'members.okInvitedBody': 'La persona recibirá un enlace para aceptar la invitación.',
  'members.okRemovedTitle': 'Miembro eliminado',
  'members.okRemovedBody': 'El acceso a esta organización se revocó.',
  'members.errorTitle': 'No se pudo completar la acción',
  'members.error.invalid_email': 'Introduce una dirección de correo válida.',
  'members.error.conflict': 'Ese miembro ya existe en la organización.',
  'members.error.forbidden': 'Tu rol no permite gestionar miembros.',
  'members.error.not_found': 'El miembro ya no existe.',
  'members.error.invalid': 'La solicitud no es válida.',
  'members.error.unavailable': 'La API no está disponible en este momento.',
  'members.noAccessTitle': 'Sin acceso a miembros',
  'members.noAccessBody': 'Tu rol no incluye {permission}.',
  'members.emptyTitle': 'No hay miembros visibles',
  'members.tableAria': 'Miembros',
  'members.caption': 'Miembros activos e invitados de la organización.',
  'members.columnPerson': 'Persona',
  'members.columnEmail': 'Correo',
  'members.columnRole': 'Rol',
  'members.columnStatus': 'Estado',
  'members.columnActions': 'Acciones',
  'members.you': '(tú)',
  'members.remove': 'Eliminar',
  'members.removing': 'Eliminando…',
  'members.inviteTitle': 'Invitar miembro',
  'members.inviteHint': 'La invitación caduca en 48 horas. Solo owner y admin pueden invitar.',
  'members.emailLabel': 'Correo electrónico',
  'members.roleLabel': 'Rol',
  'members.inviteSubmit': 'Enviar invitación',
  'members.inviting': 'Invitando…',

  'error.eyebrow': 'Error',
  'error.forbiddenEyebrow': 'Acceso restringido',
  'error.forbiddenTitle': 'No tienes acceso a esta organización',
  'error.deniedTitle': 'Acceso no permitido',
  'error.forbiddenBody':
    'Tu usuario no pertenece a esta organización o no tiene permiso para esta acción. Si crees que es un error, contacta con un administrador.',
  'error.title': 'No se pudo cargar la página',
  'error.body':
    'La API no respondió correctamente o la operación no está disponible en este momento.',
  'error.reference': 'Referencia:',
  'error.retry': 'Reintentar',
  'error.backHome': 'Volver al inicio',
  'error.unexpectedEyebrow': 'Error inesperado',
  'error.unexpectedTitle': 'La aplicación no pudo arrancar',
  'error.unexpectedBody':
    'Se produjo un fallo al renderizar la aplicación. Inténtalo de nuevo; si persiste, consulta los logs del servicio web.',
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
