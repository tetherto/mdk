import { describe, expect, it } from 'vitest'
import { getRolesFromAuthToken } from '../token-utils'

describe('getRolesFromAuthToken', () => {
  describe('valid tokens', () => {
    it.each([
      {
        token: 'user_id:123:roles:admin:moderator:viewer',
        expected: ['admin', 'moderator', 'viewer'],
        description: 'multiple roles',
      },
      {
        token: 'user_id:456:roles:admin',
        expected: ['admin'],
        description: 'single role',
      },
      {
        token: 'session:abc:roles:super_admin:content_moderator',
        expected: ['super_admin', 'content_moderator'],
        description: 'roles with underscores',
      },
      {
        token: 'token:xyz:roles:admin:*:viewer',
        expected: ['admin', '*', 'viewer'],
        description: 'roles with asterisks',
      },
      {
        token: 'roles:admin:editor',
        expected: ['admin', 'editor'],
        description: 'roles at start',
      },
    ])('should extract $description', ({ token, expected }) => {
      expect(getRolesFromAuthToken(token)).toEqual(expected)
    })
  })

  describe('invalid or empty tokens', () => {
    it.each([
      { token: undefined, expected: [], description: 'undefined token' },
      { token: '', expected: [], description: 'empty string' },
      { token: 'user_id:789:roles:', expected: [], description: 'empty roles' },
      { token: 'invalid-format', expected: [], description: 'malformed token' },
      { token: 'user:123:permissions:read', expected: [], description: 'missing roles key' },
    ])('should return empty array for $description', ({ token, expected }) => {
      expect(getRolesFromAuthToken(token as string | undefined)).toEqual(expected)
    })
  })

  describe('edge cases', () => {
    it('should filter out empty strings from roles', () => {
      const token = 'roles:admin::viewer'
      expect(getRolesFromAuthToken(token)).toEqual(['admin', 'viewer'])
    })

    it('should not match uppercase roles', () => {
      const token = 'roles:Admin:MODERATOR'
      expect(getRolesFromAuthToken(token)).toEqual([])
    })
  })

  /* `roles` must be a whole colon-delimited segment. The parse used to find the
   * substring `roles:` anywhere, so token material that merely contained it
   * produced a role list the Gateway never granted — and `gatewayRedirectAuth`
   * re-sends that list on every refresh. */
  describe('segment anchoring', () => {
    it.each([
      { token: 'user_roles:admin:viewer', description: 'an id ending in "roles"' },
      { token: 'session:abc:myroles:admin', description: 'a segment ending in "roles"' },
      { token: 'session:abc:rolesx:admin', description: 'a segment starting with "roles"' },
    ])('returns no roles for $description', ({ token }) => {
      expect(getRolesFromAuthToken(token)).toEqual([])
    })

    it('still reads a properly delimited roles segment', () => {
      expect(getRolesFromAuthToken('user_roles:123:roles:admin')).toEqual(['admin'])
    })

    it('stops at the first segment that is not role-shaped', () => {
      /* The old regex captured `[a-z_*:]*`, which cut `x9y` in half and kept
       * the `x`. Trailing token material is not a role. */
      expect(getRolesFromAuthToken('roles:admin:x9y:viewer')).toEqual(['admin'])
      expect(getRolesFromAuthToken('roles:admin:Viewer')).toEqual(['admin'])
    })

    it('does not let a crafted token invent a wildcard grant', () => {
      expect(getRolesFromAuthToken('attacker_roles:*')).toEqual([])
    })
  })

  /*
   * Every fixture above is invented. These are not: this is the template
   * `_issueDbToken` writes in `@tetherto/svc-facs-auth`, the facility the legacy
   * mining Gateway issues tokens with —
   *
   *   `${pfx}:${scope}:${uuid}-${userId}${strRoles}`
   *   strRoles = roles.length ? '-roles:' + roles.join(':') : ''
   *
   * — so the marker arrives glued to the user id by a hyphen and is not a
   * colon-delimited segment of its own. Anchoring on a whole `roles` segment
   * therefore matched nothing, and `gatewayRedirectAuth.refresh()` posted an
   * empty role list every 250 s; `regenerateToken` defaults `roles` to `[]`, so
   * the reissued token came back carrying none.
   *
   * The uuid is synthetic — these are not captured credentials.
   */
  describe('the shape the mining Gateway issues', () => {
    const UUID = '00000000-0000-4000-8000-000000000000'

    it('reads the roles off a token the Gateway would issue', () => {
      expect(getRolesFromAuthToken(`pub:api:${UUID}-2-roles:site_manager:field_operator`)).toEqual([
        'site_manager',
        'field_operator',
      ])
    })

    it('reads a single role, and the superadmin wildcard', () => {
      expect(getRolesFromAuthToken(`pub:api:${UUID}-1-roles:admin`)).toEqual(['admin'])
      expect(getRolesFromAuthToken(`pub:api:${UUID}-1-roles:*`)).toEqual(['*'])
    })

    it('returns none for the role-less token the facility writes when roles are empty', () => {
      /* `strRoles` is '' when the list is empty, so there is no marker at all —
       * this is exactly what a refresh that sent no roles got back. */
      expect(getRolesFromAuthToken(`pub:api:${UUID}-2`)).toEqual([])
    })
  })
})
