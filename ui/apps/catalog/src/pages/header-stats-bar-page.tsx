import {
  consumptionLevelOf,
  HeaderConsumptionBox,
  HeaderEfficiencyBox,
  HeaderHashrateBox,
  HeaderMinersBox,
  HeaderStatsBar,
  poolInactiveOf,
  scaleHashrate,
} from '@tetherto/mdk-react-devkit/domain'
import type { JSX } from 'react'

import { DemoBlock } from '../components/demo-block'
import { DemoPageHeader } from '../components/demo-page-header'

/** Site power bands for the demo, in MW. */
const CONSUMPTION_LEVELS = { low: 2, medium: 5, high: 8, critical: 9 }

/** A small pool's 0.103 PH/s, in the unit that reads best. */
const SMALL_POOL = scaleHashrate(0.103)

export const HeaderStatsBarPage = (): JSX.Element => (
  <section className="demo-section">
    <DemoPageHeader
      title="Header Stats Bar"
      description="Four-box dashboard strip rendered in the middle slot of <AppHeader>. Compose any of HeaderMinersBox, HeaderHashrateBox, HeaderConsumptionBox, HeaderEfficiencyBox."
    />

    <DemoBlock
      title="Typical site snapshot"
      description="App-side and pool-side numbers populated end-to-end."
    >
      <HeaderStatsBar>
        <HeaderMinersBox
          total={2188}
          online={158}
          error={1}
          offline={57}
          appTotal={216}
          poolTotal={205}
          poolOnline={201}
          poolMismatch={poolInactiveOf(205, 201)}
        />
        <HeaderHashrateBox appPhs={63.262} poolPhs={52.687} />
        <HeaderConsumptionBox valueMw={1.663} />
        <HeaderEfficiencyBox valueWthS={26.29} />
      </HeaderStatsBar>
    </DemoBlock>

    <DemoBlock
      title="Loading — all numbers undefined"
      description="Each box renders an em-dash fallback when its value is missing. A site that has pools passes showPool so the pool row holds its space during the initial fetch instead of appearing when the query resolves."
    >
      <HeaderStatsBar>
        <HeaderMinersBox showPool />
        <HeaderHashrateBox showPool />
        <HeaderConsumptionBox />
        <HeaderEfficiencyBox />
      </HeaderStatsBar>
    </DemoBlock>

    <DemoBlock
      title="Site with no pool"
      description="No pool-side props passed, so the pool row is dropped rather than reading Pool —. The miners box keeps its app-side online / total ratio."
    >
      <HeaderStatsBar>
        <HeaderMinersBox total={2188} online={158} error={1} offline={57} appTotal={216} />
        <HeaderHashrateBox appPhs={63.262} />
        <HeaderConsumptionBox valueMw={1.663} />
        <HeaderEfficiencyBox valueWthS={26.29} />
      </HeaderStatsBar>
    </DemoBlock>

    <DemoBlock
      title="Consumption bands and small pools"
      description="level colors the consumption reading by its band, worked out with consumptionLevelOf from the site's power bands (red flashes from critical up); alert swaps in a warning icon. scaleHashrate puts a pool under 1 PH/s in TH/s."
    >
      <HeaderStatsBar>
        <HeaderHashrateBox appPhs={354.106} poolPhs={SMALL_POOL.value} poolUnit={SMALL_POOL.unit} />
        <HeaderConsumptionBox valueMw={5.2} level={consumptionLevelOf(5.2, CONSUMPTION_LEVELS)} />
        <HeaderConsumptionBox valueMw={8.43} level={consumptionLevelOf(8.43, CONSUMPTION_LEVELS)} />
        <HeaderConsumptionBox
          valueMw={9.1}
          level={consumptionLevelOf(9.1, CONSUMPTION_LEVELS)}
          alert="Above the site's power limit"
        />
      </HeaderStatsBar>
    </DemoBlock>

    <DemoBlock
      title="Boxes in isolation"
      description="Each box also renders standalone — useful when you only need one of the metrics on a sub-page."
    >
      <HeaderStatsBar>
        <HeaderMinersBox total={2188} online={158} error={1} offline={57} />
      </HeaderStatsBar>
      <HeaderStatsBar>
        <HeaderHashrateBox appPhs={63.262} poolPhs={52.687} />
      </HeaderStatsBar>
      <HeaderStatsBar>
        <HeaderConsumptionBox valueMw={1.663} />
        <HeaderEfficiencyBox valueWthS={26.29} />
      </HeaderStatsBar>
    </DemoBlock>
  </section>
)
