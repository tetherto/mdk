// Images `ui-src/` imports, e.g. the app's `icon`. The library build inlines
// each into `ui/index.js` as a data URL, so it ships with the app package.
declare module '*.svg' {
  const url: string
  export default url
}
declare module '*.png' {
  const url: string
  export default url
}
