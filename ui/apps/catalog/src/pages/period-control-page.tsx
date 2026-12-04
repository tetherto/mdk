import { useNow, usePeriod } from '@tetherto/mdk-react-adapter'
import { PeriodControl } from '@tetherto/mdk-react-devkit/domain'
import { periodSearchParams } from '@tetherto/mdk-ui-foundation'
import {
  BITCOIN_UNIT_LABELS,
  BITCOIN_UNIT_LIST,
  ControlGroup,
  CurrencyToggler,
  isBitcoinUnit,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@tetherto/mdk-react-devkit/primitives'
import type { BitcoinUnit } from '@tetherto/mdk-react-devkit/primitives'
import { useState } from 'react'
import type { JSX } from 'react'
import { useSearchParams } from 'react-router'

import { DemoBlock } from '../components/demo-block'
import { DemoPageHeader } from '../components/demo-page-header'

const TIMEZONE = 'UTC'

const MINER_TYPES = [
  { value: 'all', label: 'All miner types' },
  { value: 's21', label: 'Antminer S21 Hydro (immersion, container rack A)' },
  { value: 'm60', label: 'Whatsminer M60S' },
]

export const PeriodControlPage = (): JSX.Element => {
  // Moves on each minute, so a rolling preset keeps rolling
  const now = useNow()
  const state = usePeriod(useSearchParams(), TIMEZONE, { preset: '30d' })
  const [minerType, setMinerType] = useState('all')
  const [unit, setUnit] = useState<BitcoinUnit>('BTC')

  return (
    <section className="demo-section">
      <DemoPageHeader
        title="Period Control"
        description="A report's period (a rolling preset or custom days), its buckets, the page's own controls and Reset. The period lives in the URL through usePeriod."
      />
      <DemoBlock
        title="With the page's own controls"
        description="Each of the page's controls sits in a ControlGroup, between Buckets and Reset. The Miner type menu is as wide as its longest option."
      >
        <PeriodControl state={state} timezone={TIMEZONE}>
          <ControlGroup label="Miner type">
            <Select value={minerType} onValueChange={setMinerType}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {MINER_TYPES.map((t) => (
                  <SelectItem key={t.value} value={t.value}>
                    {t.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </ControlGroup>
          <ControlGroup label="Bitcoin unit">
            <CurrencyToggler
              value={unit}
              onChange={(value) => {
                if (isBitcoinUnit(value)) setUnit(value)
              }}
              currencies={BITCOIN_UNIT_LIST.map((u) => ({
                value: u,
                label: BITCOIN_UNIT_LABELS[u],
              }))}
            />
          </ControlGroup>
        </PeriodControl>
        <p className="demo-section__label">
          Route query: ?{periodSearchParams(state.query).toString()} · clock{' '}
          {new Date(now).toISOString()}
        </p>
      </DemoBlock>
      <DemoBlock
        title="Period only"
        description="showGranularity={false}, for a page with one figure per period."
      >
        <PeriodControl state={state} timezone={TIMEZONE} showGranularity={false} />
      </DemoBlock>
    </section>
  )
}
