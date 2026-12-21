# Alarm

Mining-domain feedback components for rendering alarm timelines and alert details.

## Components

### `AlarmContents`

Body region of an alarm card. Renders a scrollable list of `AlarmRow` entries from a `TimelineItemData` array, or an `EmptyState` when no data is present.

Its props are [generated from its types](alarm-contents/USAGE.md#props).

### `AlarmRow`

Single alarm-feed row with a severity dot, timestamp, source device label, and the alert message.

Its props are [generated from its types](alarm-row/USAGE.md#props).

## Types

```ts
type AlarmItemData = {
  title: string
  subtitle: string
  body: string        // pipe-separated segments rendered as separate lines
  uuid?: string       // used for routing on click
  status: string      // controls severity color and icon
  [key: string]: unknown
}

type TimelineItemData = {
  item: AlarmItemData
  dot: ReactNode
  children: ReactNode
}
```

## Notes

- Category: `feedback` | Domain: `mining-operations` | Capability: `incident-alerts` | Tier: `agent-ready`
- Severity color is driven by `status` via `ALERT_COLOR_MAP` (defined in [`alarm-row-constants.tsx`](./alarm-row/alarm-row-constants.tsx))
- `AlarmContents` renders a plain `ReactNode` fallback when `alarmsData` is not an array
