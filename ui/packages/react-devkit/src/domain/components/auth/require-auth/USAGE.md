# RequireAuth

Route guard that reads the session token from the store the active
`AuthProvider` publishes (via `useAuth`, which falls back to the `authStore`
singleton) and renders children only when a token is present. Router-agnostic:
pass any node (typically `<Navigate />`) as the `fallback`, and on a
hash-routed shell pass the router's location as `currentPath`.

Also exports `consumeLastVisitedPath()` so the sign-in page can return the
user to wherever they were redirected from.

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
