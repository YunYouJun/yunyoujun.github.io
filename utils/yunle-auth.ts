export const YUNLE_AUTH_ISSUER = 'https://auth.yunle.fun/api/auth'
export const YUNLE_BLOG_CLIENT_ID = 'yunyoujun-blog-web'
export const YUNLE_API_RESOURCE = 'https://api.yunle.fun'
export const YUNLE_AUTH_SCOPE = 'openid profile email offline_access'

export const OIDC_TX_STORAGE_KEY = 'yunle:blog-comments:oidc-tx'
export const BLOG_SESSION_STORAGE_KEY = 'yunle:blog-comments:session'
export const PENDING_DRAFT_STORAGE_KEY = 'yunle:blog-comments:pending-draft'
export const SILENT_SSO_ATTEMPTED_KEY = 'yunle:blog-comments:silent-sso-attempted'
export const LOGGED_OUT_STORAGE_KEY = 'yunle:blog-comments:logged-out'

const TRANSACTION_TTL_MS = 10 * 60_000
const ACCESS_TOKEN_LEEWAY_MS = 30_000
const CALLBACK_QUERY_KEYS = [
  'code',
  'state',
  'iss',
  'error',
  'error_description',
  'session_state',
] as const
const SILENT_SSO_DISMISS_ERRORS = new Set([
  'login_required',
  'interaction_required',
  'consent_required',
  'account_selection_required',
])
const TRUSTED_SSO_REFERRER_HOSTS = new Set([
  'yunle.fun',
  'kotodama.yunyoujun.cn',
  'kotodama.elpsy.cn',
])

export interface YunleBlogUser {
  sub: string
  displayName: string
  avatarUrl: string | null
  email: string | null
}

export interface YunleBlogSession {
  accessToken: string
  refreshToken?: string
  expiresAt: number
  user: YunleBlogUser
}

export interface PendingReplyTarget {
  id: string
  authorDisplay: string
}

export interface PendingCommentDraft {
  content: string
  replyTo: PendingReplyTarget | null
}

interface StoredOidcTransaction {
  v: 1
  issuer: string
  clientId: string
  redirectUri: string
  resource: string
  scope: string
  state: string
  codeVerifier: string
  returnTo: string
  silent?: boolean
  draftKey?: string
  draftContent?: string
  draftReplyTo?: PendingReplyTarget
  expiresAt: number
}

interface PendingDraft {
  key: string
  content: string
  replyTo?: PendingReplyTarget
  savedAt: number
}

const DEFINITIVE_REFRESH_ERROR_CODES = new Set([
  'invalid_grant',
  'invalid_token',
  'invalid_client',
  'unauthorized_client',
])

export type YunleTokenResolution
  = | { status: 'ok', accessToken: string, sub: string }
    | { status: 'none' }
    | { status: 'expired' }
    | { status: 'transient_error' }

let sessionVersion = 0
let inFlightRefresh: { refreshToken: string, promise: Promise<YunleTokenResolution> } | null = null
const sessionChangeListeners = new Set<() => void>()

function notifySessionChangeListeners(): void {
  for (const listener of sessionChangeListeners) {
    try {
      listener()
    }
    catch {
      // Ignore listener errors
    }
  }
}

export function subscribeYunleSessionChange(listener: () => void): () => void {
  sessionChangeListeners.add(listener)
  return () => {
    sessionChangeListeners.delete(listener)
  }
}

function encodeBase64Url(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 1)
    binary += String.fromCharCode(bytes[i]!)
  return btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
}

function generateRandomBase64Url(byteLength = 32): string {
  if (!globalThis.crypto?.getRandomValues)
    throw new Error('Web Crypto API is unavailable')
  const bytes = new Uint8Array(byteLength)
  globalThis.crypto.getRandomValues(bytes)
  return encodeBase64Url(bytes)
}

async function derivePkceChallenge(verifier: string): Promise<string> {
  if (!globalThis.crypto?.subtle?.digest)
    throw new Error('Web Crypto SHA-256 is unavailable')
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  return encodeBase64Url(new Uint8Array(digest))
}

export function isTrustedSsoReferrer(rawReferrer: string): boolean {
  const trimmed = rawReferrer.trim()
  if (!trimmed)
    return false
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== 'https:')
      return false
    const host = parsed.hostname.toLowerCase()
    return TRUSTED_SSO_REFERRER_HOSTS.has(host) || host.endsWith('.yunle.fun')
  }
  catch {
    return false
  }
}

export function normalizeReturnTo(
  raw: string | undefined,
  options: { appendCommentsHash?: boolean } = {},
): string {
  const appendCommentsHash = options.appendCommentsHash !== false
  const fallback = appendCommentsHash
    ? '/#yunle-comments'
    : '/'
  if (!raw)
    return fallback
  const trimmed = raw.trim()
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.includes('\r') || trimmed.includes('\n'))
    return fallback
  try {
    const parsed = new URL(trimmed, 'https://www.yunyoujun.cn')
    parsed.searchParams.delete('yunle_sso')
    const normalizedPath = parsed.pathname.replace(/\/+$/, '') || '/'
    if (normalizedPath === '/auth/callback')
      return fallback
    const hash = appendCommentsHash
      ? '#yunle-comments'
      : parsed.hash
    return `${parsed.pathname}${parsed.search}${hash}`
  }
  catch {
    return fallback
  }
}

export function shouldTriggerSilentYunleSso(env: {
  pathname: string
  search: string
  referrer: string
  isBeianMode: boolean
  hasSession: boolean
  explicitlyLoggedOut: boolean
  alreadyAttempted: boolean
}): boolean {
  if (env.isBeianMode || env.hasSession || env.explicitlyLoggedOut || env.alreadyAttempted)
    return false
  const normalizedPath = env.pathname.replace(/\/+$/, '') || '/'
  if (normalizedPath === '/auth/callback')
    return false
  const hasHintParam = new URLSearchParams(env.search).get('yunle_sso') === '1'
  return hasHintParam || isTrustedSsoReferrer(env.referrer)
}

export function isYunleBlogExplicitlyLoggedOut(): boolean {
  if (typeof window === 'undefined')
    return false
  try {
    return window.localStorage.getItem(LOGGED_OUT_STORAGE_KEY) === '1'
  }
  catch {
    return false
  }
}

export function clearYunleBlogLoggedOut(): void {
  if (typeof window === 'undefined')
    return
  try {
    window.localStorage.removeItem(LOGGED_OUT_STORAGE_KEY)
  }
  catch {
    // Ignore storage errors
  }
}

export function markYunleBlogLoggedOut(): void {
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(LOGGED_OUT_STORAGE_KEY, '1')
    }
    catch {
      // Ignore storage errors
    }
  }
  clearYunleBlogSession()
}

function scrubCallbackUrl(): void {
  if (typeof window === 'undefined' || typeof window.history?.replaceState !== 'function')
    return
  try {
    const url = new URL(window.location.href)
    let modified = false
    for (const key of CALLBACK_QUERY_KEYS) {
      if (url.searchParams.has(key)) {
        url.searchParams.delete(key)
        modified = true
      }
    }
    if (modified)
      window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`)
  }
  catch {
    // Ignore history restrictions
  }
}

function readStoredTransaction(): StoredOidcTransaction | null {
  if (typeof window === 'undefined')
    return null
  try {
    const raw = window.sessionStorage.getItem(OIDC_TX_STORAGE_KEY)
    if (!raw)
      return null
    const parsed = JSON.parse(raw) as Partial<StoredOidcTransaction>
    if (
      parsed.v !== 1
      || typeof parsed.issuer !== 'string'
      || typeof parsed.clientId !== 'string'
      || typeof parsed.redirectUri !== 'string'
      || typeof parsed.resource !== 'string'
      || typeof parsed.scope !== 'string'
      || typeof parsed.state !== 'string'
      || typeof parsed.codeVerifier !== 'string'
      || typeof parsed.returnTo !== 'string'
      || typeof parsed.expiresAt !== 'number'
      || !Number.isFinite(parsed.expiresAt)
    ) {
      return null
    }
    return parsed as StoredOidcTransaction
  }
  catch {
    return null
  }
}

function normalizeReplyTarget(raw: unknown): PendingReplyTarget | null {
  if (!raw || typeof raw !== 'object')
    return null
  const candidate = raw as Partial<PendingReplyTarget>
  if (
    typeof candidate.id !== 'string'
    || !candidate.id.trim()
    || typeof candidate.authorDisplay !== 'string'
    || !candidate.authorDisplay.trim()
  ) {
    return null
  }
  return {
    id: candidate.id.trim(),
    authorDisplay: candidate.authorDisplay.trim(),
  }
}

function readRawStoredSession(): YunleBlogSession | null {
  if (typeof window === 'undefined')
    return null
  try {
    const raw = window.localStorage.getItem(BLOG_SESSION_STORAGE_KEY)
    if (!raw)
      return null
    const parsed = JSON.parse(raw) as Partial<YunleBlogSession>
    if (
      typeof parsed.accessToken !== 'string'
      || !parsed.accessToken
      || typeof parsed.expiresAt !== 'number'
      || !Number.isFinite(parsed.expiresAt)
      || !parsed.user
      || typeof parsed.user.sub !== 'string'
      || !parsed.user.sub.trim()
      || typeof parsed.user.displayName !== 'string'
    ) {
      return null
    }
    return {
      accessToken: parsed.accessToken,
      ...(typeof parsed.refreshToken === 'string' && parsed.refreshToken
        ? { refreshToken: parsed.refreshToken }
        : {}),
      expiresAt: parsed.expiresAt,
      user: {
        sub: parsed.user.sub.trim(),
        displayName: parsed.user.displayName,
        avatarUrl: typeof parsed.user.avatarUrl === 'string'
          ? parsed.user.avatarUrl
          : null,
        email: typeof parsed.user.email === 'string'
          ? parsed.user.email
          : null,
      },
    }
  }
  catch {
    return null
  }
}

function isSameActiveSession(
  startVersion: number,
  expectedRefreshToken: string,
  expectedSub: string,
): boolean {
  if (sessionVersion !== startVersion)
    return false
  const current = readRawStoredSession()
  if (!current)
    return false
  return current.refreshToken === expectedRefreshToken && current.user.sub === expectedSub
}

export function readYunleBlogSession(): YunleBlogSession | null {
  const parsed = readRawStoredSession()
  if (!parsed)
    return null
  if (Date.now() >= parsed.expiresAt - ACCESS_TOKEN_LEEWAY_MS && !parsed.refreshToken) {
    clearYunleBlogSession()
    return null
  }
  return parsed
}

function saveYunleBlogSession(session: YunleBlogSession, options: { throwOnError?: boolean } = {}): void {
  if (typeof window === 'undefined')
    return
  try {
    window.localStorage.setItem(BLOG_SESSION_STORAGE_KEY, JSON.stringify(session))
    sessionVersion += 1
    notifySessionChangeListeners()
  }
  catch (err) {
    if (options.throwOnError) {
      const detail = err instanceof Error && err.message
        ? `: ${err.message}`
        : ''
      throw new Error(`Unable to persist sign-in session in browser storage${detail}`)
    }
  }
}

export function clearYunleBlogSession(): void {
  sessionVersion += 1
  inFlightRefresh = null
  if (typeof window === 'undefined')
    return
  try {
    window.localStorage.removeItem(BLOG_SESSION_STORAGE_KEY)
  }
  catch {
    // Ignore storage errors
  }
  notifySessionChangeListeners()
}

export function clearYunleBlogSessionIfMatches(expected: {
  accessToken?: string | null
  sub?: string | null
}): boolean {
  const current = readRawStoredSession()
  if (!current)
    return false
  if (expected.accessToken !== undefined && current.accessToken !== expected.accessToken)
    return false
  if (expected.sub !== undefined && current.user.sub !== expected.sub)
    return false
  clearYunleBlogSession()
  return true
}

export function clearPendingCommentDraft(threadKey: string): void {
  if (typeof window === 'undefined')
    return
  try {
    const raw = window.sessionStorage.getItem(PENDING_DRAFT_STORAGE_KEY)
    if (!raw)
      return
    const draft = JSON.parse(raw) as Partial<PendingDraft>
    if (draft.key === threadKey)
      window.sessionStorage.removeItem(PENDING_DRAFT_STORAGE_KEY)
  }
  catch {
    // Ignore storage errors
  }
}

export function savePendingCommentDraft(
  key: string,
  content: string,
  replyTo?: PendingReplyTarget | null,
): void {
  const normalizedReply = normalizeReplyTarget(replyTo)
  if (typeof window === 'undefined' || !key || (!content.trim() && !normalizedReply))
    return
  try {
    const draft: PendingDraft = {
      key,
      content,
      ...(normalizedReply
        ? { replyTo: normalizedReply }
        : {}),
      savedAt: Date.now(),
    }
    window.sessionStorage.setItem(PENDING_DRAFT_STORAGE_KEY, JSON.stringify(draft))
  }
  catch {
    // Ignore storage errors
  }
}

export function hasPendingCommentDraft(threadKey: string): boolean {
  if (typeof window === 'undefined' || !threadKey)
    return false
  try {
    const raw = window.sessionStorage.getItem(PENDING_DRAFT_STORAGE_KEY)
    if (!raw)
      return false
    const draft = JSON.parse(raw) as Partial<PendingDraft>
    if (draft.key !== threadKey)
      return false
    const hasContent = typeof draft.content === 'string' && draft.content.length > 0
    return hasContent || Boolean(normalizeReplyTarget(draft.replyTo))
  }
  catch {
    return false
  }
}

export function consumePendingCommentDraft(threadKey: string): PendingCommentDraft | null {
  if (typeof window === 'undefined')
    return null
  try {
    const raw = window.sessionStorage.getItem(PENDING_DRAFT_STORAGE_KEY)
    if (!raw)
      return null
    const draft = JSON.parse(raw) as Partial<PendingDraft>
    if (draft.key !== threadKey)
      return null
    const content = typeof draft.content === 'string'
      ? draft.content
      : ''
    const replyTo = normalizeReplyTarget(draft.replyTo)
    if (!content && !replyTo)
      return null
    window.sessionStorage.removeItem(PENDING_DRAFT_STORAGE_KEY)
    return { content, replyTo }
  }
  catch {
    return null
  }
}

export async function startYunleBlogLogin(options: {
  returnTo?: string
  silent?: boolean
  draftKey?: string
  draftContent?: string
  draftReplyTo?: PendingReplyTarget | null
} = {}): Promise<void> {
  if (typeof window === 'undefined')
    throw new Error('OIDC login requires a browser environment')

  const silent = options.silent === true
  if (silent)
    window.sessionStorage.setItem(SILENT_SSO_ATTEMPTED_KEY, '1')
  else
    clearYunleBlogLoggedOut()

  const state = generateRandomBase64Url(32)
  const codeVerifier = generateRandomBase64Url(32)
  const codeChallenge = await derivePkceChallenge(codeVerifier)
  const redirectUri = `${window.location.origin}/auth/callback`
  const returnTo = normalizeReturnTo(
    options.returnTo ?? `${window.location.pathname}${window.location.search}${window.location.hash}`,
    { appendCommentsHash: !silent },
  )
  const draftReplyTo = normalizeReplyTarget(options.draftReplyTo)
  const hasDraft = !silent && Boolean(options.draftKey && (options.draftContent?.trim() || draftReplyTo))

  const tx: StoredOidcTransaction = {
    v: 1,
    issuer: YUNLE_AUTH_ISSUER,
    clientId: YUNLE_BLOG_CLIENT_ID,
    redirectUri,
    resource: YUNLE_API_RESOURCE,
    scope: YUNLE_AUTH_SCOPE,
    state,
    codeVerifier,
    returnTo,
    ...(silent
      ? { silent: true }
      : {}),
    ...(hasDraft
      ? {
          draftKey: options.draftKey,
          ...(options.draftContent
            ? { draftContent: options.draftContent }
            : {}),
          ...(draftReplyTo
            ? { draftReplyTo }
            : {}),
        }
      : {}),
    expiresAt: Date.now() + TRANSACTION_TTL_MS,
  }
  window.sessionStorage.setItem(OIDC_TX_STORAGE_KEY, JSON.stringify(tx))

  const authorizeUrl = new URL(`${YUNLE_AUTH_ISSUER}/oauth2/authorize`)
  authorizeUrl.searchParams.set('response_type', 'code')
  authorizeUrl.searchParams.set('client_id', YUNLE_BLOG_CLIENT_ID)
  authorizeUrl.searchParams.set('redirect_uri', redirectUri)
  authorizeUrl.searchParams.set('scope', YUNLE_AUTH_SCOPE)
  authorizeUrl.searchParams.set('state', state)
  authorizeUrl.searchParams.set('code_challenge', codeChallenge)
  authorizeUrl.searchParams.set('code_challenge_method', 'S256')
  authorizeUrl.searchParams.set('resource', YUNLE_API_RESOURCE)
  if (silent)
    authorizeUrl.searchParams.set('prompt', 'none')

  window.location.assign(authorizeUrl.toString())
}

export async function maybeStartSilentYunleSso(options: {
  isBeianMode?: boolean
} = {}): Promise<boolean> {
  if (typeof window === 'undefined')
    return false
  try {
    const alreadyAttempted = window.sessionStorage.getItem(SILENT_SSO_ATTEMPTED_KEY) === '1'
    const shouldStart = shouldTriggerSilentYunleSso({
      pathname: window.location.pathname,
      search: window.location.search,
      referrer: typeof document !== 'undefined'
        ? document.referrer
        : '',
      isBeianMode: options.isBeianMode === true,
      hasSession: Boolean(readYunleBlogSession()),
      explicitlyLoggedOut: isYunleBlogExplicitlyLoggedOut(),
      alreadyAttempted,
    })
    if (!shouldStart)
      return false
    await startYunleBlogLogin({
      silent: true,
      returnTo: `${window.location.pathname}${window.location.search}${window.location.hash}`,
    })
    return true
  }
  catch {
    return false
  }
}

export async function completeYunleBlogCallback(search = typeof window !== 'undefined'
  ? window.location.search
  : ''): Promise<{ session: YunleBlogSession | null, returnTo: string, silentDismissed?: boolean }> {
  const params = new URLSearchParams(search)
  const error = params.get('error')?.trim()
  const errorDescription = params.get('error_description')?.trim()
  const code = params.get('code')?.trim()
  const state = params.get('state')?.trim()
  const iss = params.get('iss')?.trim()

  scrubCallbackUrl()

  const tx = readStoredTransaction()
  const now = Date.now()
  if (typeof window !== 'undefined' && (now > (tx?.expiresAt ?? 0) || (state && tx && state === tx.state) || !tx))
    window.sessionStorage.removeItem(OIDC_TX_STORAGE_KEY)

  if (error) {
    if (
      tx?.silent === true
      && Boolean(state && state === tx.state)
      && now <= tx.expiresAt
      && (!iss || iss.replace(/\/+$/, '') === tx.issuer.replace(/\/+$/, ''))
      && SILENT_SSO_DISMISS_ERRORS.has(error)
    ) {
      return {
        session: null,
        returnTo: normalizeReturnTo(tx.returnTo, { appendCommentsHash: false }),
        silentDismissed: true,
      }
    }
    throw new Error(errorDescription || error)
  }
  if (!code)
    throw new Error('Missing authorization code')
  if (!tx)
    throw new Error('Login session expired or already used')
  if (!state || state !== tx.state)
    throw new Error('Invalid login state')
  if (now > tx.expiresAt)
    throw new Error('Login session expired')
  if (iss && iss.replace(/\/+$/, '') !== tx.issuer.replace(/\/+$/, ''))
    throw new Error('Unexpected authorization issuer')

  const tokenRes = await fetch(`${tx.issuer}/oauth2/token`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'Accept': 'application/json',
    },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      client_id: tx.clientId,
      redirect_uri: tx.redirectUri,
      resource: tx.resource,
      code_verifier: tx.codeVerifier,
    }).toString(),
    credentials: 'omit',
    cache: 'no-store',
  })

  const tokenPayload = await tokenRes.json().catch(() => ({})) as Record<string, unknown>
  if (!tokenRes.ok) {
    const message = typeof tokenPayload.error_description === 'string'
      ? tokenPayload.error_description
      : typeof tokenPayload.error === 'string'
        ? tokenPayload.error
        : `Token exchange failed (HTTP ${tokenRes.status})`
    throw new Error(message)
  }

  const accessToken = typeof tokenPayload.access_token === 'string'
    ? tokenPayload.access_token.trim()
    : ''
  if (!accessToken)
    throw new Error('Missing access_token')

  const expiresInSec = typeof tokenPayload.expires_in === 'number' && Number.isFinite(tokenPayload.expires_in)
    ? tokenPayload.expires_in
    : 300
  const refreshToken = typeof tokenPayload.refresh_token === 'string' && tokenPayload.refresh_token.trim()
    ? tokenPayload.refresh_token.trim()
    : undefined

  const userinfoRes = await fetch(`${tx.issuer}/oauth2/userinfo`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/json',
    },
    credentials: 'omit',
    cache: 'no-store',
  })
  if (!userinfoRes.ok)
    throw new Error('Unable to verify YunLeFun account identity')
  const info = await userinfoRes.json().catch(() => ({})) as Record<string, unknown>
  const sub = typeof info.sub === 'string'
    ? info.sub.trim()
    : ''
  if (!sub)
    throw new Error('Unable to verify YunLeFun account identity')
  const displayName = (typeof info.name === 'string' && info.name.trim())
    ? info.name.trim()
    : (typeof info.preferred_username === 'string' && info.preferred_username.trim())
        ? info.preferred_username.trim()
        : '云乐坊用户'
  const avatarUrl = typeof info.picture === 'string' && info.picture.trim()
    ? info.picture.trim()
    : null
  const email = typeof info.email === 'string' && info.email.trim()
    ? info.email.trim()
    : null
  const user: YunleBlogUser = { sub, displayName, avatarUrl, email }

  const session: YunleBlogSession = {
    accessToken,
    ...(refreshToken
      ? { refreshToken }
      : {}),
    expiresAt: Date.now() + expiresInSec * 1000,
    user,
  }
  clearYunleBlogLoggedOut()
  saveYunleBlogSession(session, { throwOnError: true })

  if (tx.draftKey && (tx.draftContent?.trim() || tx.draftReplyTo?.id))
    savePendingCommentDraft(tx.draftKey, tx.draftContent ?? '', tx.draftReplyTo ?? null)

  return {
    session,
    returnTo: normalizeReturnTo(tx.returnTo, { appendCommentsHash: !tx.silent }),
  }
}

export async function resolveYunleAccessToken(options: {
  expectedSub?: string
} = {}): Promise<YunleTokenResolution> {
  const session = readRawStoredSession()
  if (!session)
    return { status: 'none' }
  if (options.expectedSub && session.user.sub !== options.expectedSub)
    return { status: 'none' }
  if (Date.now() < session.expiresAt - ACCESS_TOKEN_LEEWAY_MS) {
    return {
      status: 'ok',
      accessToken: session.accessToken,
      sub: session.user.sub,
    }
  }
  if (!session.refreshToken) {
    clearYunleBlogSessionIfMatches({ accessToken: session.accessToken, sub: session.user.sub })
    return { status: 'expired' }
  }
  const expectedRefreshToken = session.refreshToken
  const expectedSub = session.user.sub
  if (inFlightRefresh && inFlightRefresh.refreshToken === expectedRefreshToken)
    return inFlightRefresh.promise

  const startVersion = sessionVersion
  const refreshEntry = {
    refreshToken: expectedRefreshToken,
    promise: Promise.resolve<YunleTokenResolution>({ status: 'none' }),
  }
  refreshEntry.promise = (async (): Promise<YunleTokenResolution> => {
    try {
      const res = await fetch(`${YUNLE_AUTH_ISSUER}/oauth2/token`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'Accept': 'application/json',
        },
        body: new URLSearchParams({
          grant_type: 'refresh_token',
          refresh_token: expectedRefreshToken,
          client_id: YUNLE_BLOG_CLIENT_ID,
          resource: YUNLE_API_RESOURCE,
        }).toString(),
        credentials: 'omit',
        cache: 'no-store',
      })
      const data = await res.json().catch(() => ({})) as Record<string, unknown>
      if (!res.ok) {
        const errorCode = typeof data.error === 'string'
          ? data.error.trim().toLowerCase()
          : ''
        const isDefinitiveInvalidation = res.status === 400
          || res.status === 401
          || DEFINITIVE_REFRESH_ERROR_CODES.has(errorCode)
        if (isDefinitiveInvalidation) {
          if (isSameActiveSession(startVersion, expectedRefreshToken, expectedSub)) {
            clearYunleBlogSession()
            return { status: 'expired' }
          }
          return { status: 'none' }
        }
        return { status: 'transient_error' }
      }
      const accessToken = typeof data.access_token === 'string'
        ? data.access_token.trim()
        : ''
      if (!accessToken) {
        if (isSameActiveSession(startVersion, expectedRefreshToken, expectedSub)) {
          clearYunleBlogSession()
          return { status: 'expired' }
        }
        return { status: 'none' }
      }
      if (!isSameActiveSession(startVersion, expectedRefreshToken, expectedSub))
        return { status: 'none' }
      const expiresInSec = typeof data.expires_in === 'number' && Number.isFinite(data.expires_in)
        ? data.expires_in
        : 300
      const nextRefresh = typeof data.refresh_token === 'string' && data.refresh_token.trim()
        ? data.refresh_token.trim()
        : expectedRefreshToken
      saveYunleBlogSession({
        ...session,
        accessToken,
        refreshToken: nextRefresh,
        expiresAt: Date.now() + expiresInSec * 1000,
      })
      return {
        status: 'ok',
        accessToken,
        sub: session.user.sub,
      }
    }
    catch {
      return { status: 'transient_error' }
    }
    finally {
      if (inFlightRefresh === refreshEntry)
        inFlightRefresh = null
    }
  })()

  inFlightRefresh = refreshEntry
  return refreshEntry.promise
}

export async function getValidYunleAccessToken(): Promise<string | null> {
  const result = await resolveYunleAccessToken()
  return result.status === 'ok'
    ? result.accessToken
    : null
}
