import assert from 'node:assert/strict'
// eslint-disable-next-line test/no-import-node-test
import test from 'node:test'
import {
  completeYunleBlogCallback,
  isTrustedSsoReferrer,
  normalizeReturnTo,
  OIDC_TX_STORAGE_KEY,
  shouldTriggerSilentYunleSso,
  YUNLE_API_RESOURCE,
  YUNLE_AUTH_ISSUER,
  YUNLE_AUTH_SCOPE,
  YUNLE_BLOG_CLIENT_ID,
} from '../utils/yunle-auth'

function createMemoryStorage(): Storage {
  const map = new Map<string, string>()
  return {
    get length() {
      return map.size
    },
    clear() {
      map.clear()
    },
    getItem(key: string) {
      return map.has(key)
        ? map.get(key)!
        : null
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null
    },
    removeItem(key: string) {
      map.delete(key)
    },
    setItem(key: string, value: string) {
      map.set(key, String(value))
    },
  }
}

test('isTrustedSsoReferrer accepts only HTTPS YunLeFun and Kotodama hosts', () => {
  assert.equal(isTrustedSsoReferrer('https://www.yunle.fun/'), true)
  assert.equal(isTrustedSsoReferrer('https://auth.yunle.fun/login'), true)
  assert.equal(isTrustedSsoReferrer('https://cms.yunle.fun/comments'), true)
  assert.equal(isTrustedSsoReferrer('https://kotodama.yunyoujun.cn/'), true)
  assert.equal(isTrustedSsoReferrer('https://kotodama.elpsy.cn/'), true)

  assert.equal(isTrustedSsoReferrer('http://www.yunle.fun/'), false)
  assert.equal(isTrustedSsoReferrer('https://evil-yunle.fun/'), false)
  assert.equal(isTrustedSsoReferrer('https://yunle.fun.evil.com/'), false)
  assert.equal(isTrustedSsoReferrer('https://google.com/'), false)
  assert.equal(isTrustedSsoReferrer('not-a-url'), false)
})

test('shouldTriggerSilentYunleSso respects hints, guards, and callback exclusion', () => {
  const base = {
    pathname: '/about',
    search: '',
    referrer: '',
    isBeianMode: false,
    hasSession: false,
    explicitlyLoggedOut: false,
    alreadyAttempted: false,
  }

  assert.equal(shouldTriggerSilentYunleSso(base), false)
  assert.equal(shouldTriggerSilentYunleSso({ ...base, search: '?yunle_sso=1' }), true)
  assert.equal(shouldTriggerSilentYunleSso({ ...base, referrer: 'https://www.yunle.fun/' }), true)
  assert.equal(shouldTriggerSilentYunleSso({ ...base, referrer: 'https://google.com/' }), false)

  assert.equal(shouldTriggerSilentYunleSso({ ...base, search: '?yunle_sso=1', isBeianMode: true }), false)
  assert.equal(shouldTriggerSilentYunleSso({ ...base, search: '?yunle_sso=1', hasSession: true }), false)
  assert.equal(shouldTriggerSilentYunleSso({ ...base, search: '?yunle_sso=1', explicitlyLoggedOut: true }), false)
  assert.equal(shouldTriggerSilentYunleSso({ ...base, search: '?yunle_sso=1', alreadyAttempted: true }), false)
  assert.equal(shouldTriggerSilentYunleSso({ ...base, pathname: '/auth/callback', search: '?yunle_sso=1' }), false)
  assert.equal(shouldTriggerSilentYunleSso({ ...base, pathname: '/auth/callback/', referrer: 'https://www.yunle.fun/' }), false)
})

test('normalizeReturnTo strips yunle_sso, rejects unsafe paths, and toggles comments hash', () => {
  assert.equal(
    normalizeReturnTo('/posts/cook-app?yunle_sso=1&tab=demo#section', { appendCommentsHash: false }),
    '/posts/cook-app?tab=demo#section',
  )
  assert.equal(
    normalizeReturnTo('/posts/cook-app?yunle_sso=1&tab=demo#section', { appendCommentsHash: true }),
    '/posts/cook-app?tab=demo#yunle-comments',
  )
  assert.equal(normalizeReturnTo('//evil.example.com/phish', { appendCommentsHash: false }), '/')
  assert.equal(normalizeReturnTo('/auth/callback?code=123', { appendCommentsHash: false }), '/')
  assert.equal(normalizeReturnTo('/auth/callback/', { appendCommentsHash: true }), '/#yunle-comments')
})

test('completeYunleBlogCallback silently dismisses valid silent login_required and rejects mismatches', async () => {
  const prevWindow = globalThis.window
  const sessionStorage = createMemoryStorage()
  const localStorage = createMemoryStorage()

  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      sessionStorage,
      localStorage,
      location: { href: 'https://www.yunyoujun.cn/auth/callback', origin: 'https://www.yunyoujun.cn' },
      history: {
        state: null,
        replaceState() {},
      },
    },
  })

  try {
    const validTx = {
      v: 1,
      issuer: YUNLE_AUTH_ISSUER,
      clientId: YUNLE_BLOG_CLIENT_ID,
      redirectUri: 'https://www.yunyoujun.cn/auth/callback',
      resource: YUNLE_API_RESOURCE,
      scope: YUNLE_AUTH_SCOPE,
      state: 'expected-state',
      codeVerifier: 'verifier',
      returnTo: '/about?from=yunle',
      silent: true,
      expiresAt: Date.now() + 60_000,
    }

    sessionStorage.setItem(OIDC_TX_STORAGE_KEY, JSON.stringify(validTx))
    const dismissed = await completeYunleBlogCallback(`?error=login_required&state=expected-state&iss=${encodeURIComponent(YUNLE_AUTH_ISSUER)}`)
    assert.deepEqual(dismissed, {
      session: null,
      returnTo: '/about?from=yunle',
      silentDismissed: true,
    })

    sessionStorage.setItem(OIDC_TX_STORAGE_KEY, JSON.stringify(validTx))
    await assert.rejects(
      () => completeYunleBlogCallback(`?error=login_required&state=wrong-state&iss=${encodeURIComponent(YUNLE_AUTH_ISSUER)}`),
      /login_required/,
    )

    sessionStorage.setItem(OIDC_TX_STORAGE_KEY, JSON.stringify({ ...validTx, silent: false }))
    await assert.rejects(
      () => completeYunleBlogCallback(`?error=login_required&state=expected-state&iss=${encodeURIComponent(YUNLE_AUTH_ISSUER)}`),
      /login_required/,
    )
  }
  finally {
    if (prevWindow === undefined)
      delete (globalThis as { window?: unknown }).window
    else
      Object.defineProperty(globalThis, 'window', { configurable: true, value: prevWindow })
  }
})
