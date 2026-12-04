import { Tag } from '@tetherto/mdk-react-devkit/primitives'

import type { JSX } from 'react'

export const TagsPage = (): JSX.Element => {
  return (
    <section className="demo-section">
      <h2 className="demo-section__title">Tags</h2>
      <div className="demo-section__tags">
        <Tag color="green">Active</Tag>
        <Tag color="amber">Pending</Tag>
        <Tag color="red">Inactive</Tag>
        <Tag color="blue">Processing</Tag>
        <Tag color="dark">Draft</Tag>
      </div>
      <h3>Any colour (tinted)</h3>
      <div className="demo-section__tags">
        <Tag color="#72f59e">1,204</Tag>
        <Tag color="#ff6b6b">17</Tag>
        <Tag color="#4e9fff">86</Tag>
        <Tag color="var(--mdk-color-primary)">Estimated</Tag>
      </div>
    </section>
  )
}
