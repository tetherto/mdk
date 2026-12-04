/**
 * Runnable example for SegmentedControl and BitcoinUnitToggle.
 */
import { useState } from 'react'
import type { BitcoinUnit } from '@tetherto/mdk-react-devkit'
import { BitcoinUnitToggle, SegmentedControl } from '@tetherto/mdk-react-devkit'

const VIEWS = [
  { value: 'site', label: 'Site View' },
  { value: 'type', label: 'Miner Type View' },
  { value: 'unit', label: 'Mining Unit View' },
] as const

type View = (typeof VIEWS)[number]['value']

export const SegmentedControlExample = () => {
  const [view, setView] = useState<View>('site')
  const [unit, setUnit] = useState<BitcoinUnit>('BTC')

  return (
    <div className="mdk-example-col">
      <SegmentedControl
        fullWidth
        options={VIEWS}
        value={view}
        onChange={setView}
        itemAriaLabel={(label) => `Show ${label}`}
      />

      {/* The same views in a narrow card: the tabs wrap and stay even */}
      <div className="mdk-example-col mdk-example-col--narrow">
        <SegmentedControl
          fullWidth
          options={VIEWS}
          value={view}
          onChange={setView}
          itemAriaLabel={(label) => `Show ${label}`}
        />
      </div>

      <BitcoinUnitToggle label="Bitcoin Unit" value={unit} onChange={setUnit} />
    </div>
  )
}
