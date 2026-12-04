import { useState } from 'react'
import type { JSX } from 'react'
import type { BitcoinUnit } from '@tetherto/mdk-react-devkit/primitives'
import {
  BitcoinUnitToggle,
  CurrencyToggler,
  SegmentedControl,
} from '@tetherto/mdk-react-devkit/primitives'

import { DemoBlock } from '../components/demo-block'

const VIEWS = [
  { value: 'site', label: 'Site View' },
  { value: 'type', label: 'Miner Type View' },
  { value: 'unit', label: 'Mining Unit View' },
] as const

type View = (typeof VIEWS)[number]['value']

export const CurrencyTogglerPage = (): JSX.Element => {
  const [currency1, setCurrency1] = useState('USD')
  const [currency2, setCurrency2] = useState('BTC')
  const [view, setView] = useState<View>('site')
  const [bitcoinUnit, setBitcoinUnit] = useState<BitcoinUnit>('BTC')

  return (
    <section className="demo-section">
      <h2 className="demo-section__title">Currency Toggler</h2>
      <DemoBlock title="CurrencyToggler">
        <div className="demo-section__column demo-section__column--tight">
          <div>
            <p className="demo-section__label">USD / BTC</p>
            <CurrencyToggler
              currencies={['USD', 'BTC']}
              value={currency1}
              onChange={setCurrency1}
            />
          </div>
          <div>
            <p className="demo-section__label">BTC / SAT</p>
            <CurrencyToggler
              currencies={['BTC', 'SAT']}
              value={currency2}
              onChange={setCurrency2}
            />
          </div>
          <div>
            <p className="demo-section__label">With Disabled</p>
            <CurrencyToggler
              currencies={[
                { value: 'Active', label: 'Active' },
                { value: 'Disabled', label: 'Disabled', disabled: true },
              ]}
              value="Active"
              onChange={() => {}}
            />
          </div>
        </div>
      </DemoBlock>
      <DemoBlock
        title="SegmentedControl"
        description="A page's views as a full-width tab bar, typed to its options' values."
      >
        <SegmentedControl
          fullWidth
          options={VIEWS}
          value={view}
          onChange={setView}
          itemAriaLabel={(label) => `Show ${label}`}
        />
      </DemoBlock>
      <DemoBlock title="BitcoinUnitToggle" description="BTC / Sats under a Bitcoin Unit label.">
        <BitcoinUnitToggle label="Bitcoin Unit" value={bitcoinUnit} onChange={setBitcoinUnit} />
      </DemoBlock>
    </section>
  )
}
