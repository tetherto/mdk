# RequireAuth

Route guard that reads the session token from the store the active
`AuthProvider` publishes (via `useAuth`, which falls back to the `authStore`
singleton) and renders children only when a token is present. Router-agnostic:
pass any node (typically `<Navigate />`) as the `fallback`, and on a
hash-routed shell pass the router's location as `currentPath`.

Also exports `consumeLastVisitedPath()` so the sign-in page can return the
user to wherever they were redirected from.

Both the path it stores and the path it hands back are checked to be on this
origin, so the value is safe to pass straight to a router. Anything else —
`//evil.com/x`, `/\evil.com`, an absolute URL, a `javascript:` scheme — reads
back as `null`, and the caller falls through to its own default.

The value is attacker-reachable: a browser normalizes
`https://your-app//evil.com/x` to a `pathname` of `//evil.com/x`, and a shell
that mounts this guard under `/` stores exactly that on its way to the sign-in
page. What happens next is the consumer's router's business, which is why this
component — router-agnostic by design — cannot leave it to them. React Router
v8 refuses an external target itself and throws
`External navigation is not allowed`, so the visitor signs in successfully and
is then stranded on a sign-in page that threw. A consumer that assigns
`window.location.href` instead, or one on a router without that check, is
carried off-site.

<!-- BEGIN GENERATED: props — do not edit; npm run generate:usage-proptables (source: component JSDoc/types via registry.json) -->
## Props

| Prop | Status | Type / Options | Default | Description |
|------|--------|----------------|---------|-------------|
| `children` | Required | `React.ReactNode` | - | Rendered when a token is present |
| `fallback` | Required | `React.ReactNode` | - | Rendered when no token is present — typically `<Navigate to="/signin" />` |
| `currentPath` | Optional | `string` | `the browser's pathname + search + hash` | What to remember as "where the visitor was". Defaults to the browser's own location, which is what a path router shows. A hash-routed shell has to pass its router's location instead: there the browser's pathname is always `/` and the route lives in the hash, so the default would store `/#/site` where the router expects `/site` |
| `rememberPath` | Optional | `boolean` | `true` | When true (default), the current location is persisted to sessionStorage before rendering the fallback so the sign-in flow can return there |
<!-- END GENERATED: props -->

## Example

```tsx
import { Navigate, Route, Routes } from 'react-router'
import { RequireAuth, consumeLastVisitedPath } from '@tetherto/mdk-react-devkit'

const Router = () => (
  <Routes>
    <Route
      path='/dashboard'
      element={
        <RequireAuth fallback={<Navigate to='/signin' replace />}>
          <Dashboard />
        </RequireAuth>
      }
    />
  </Routes>
)

const SignIn = () => {
  const token = useAuthToken()
  if (token) {
    const next = consumeLastVisitedPath() ?? '/dashboard'
    return <Navigate to={next} replace />
  }
  return <SignInGoogleButton />
}
```
