/**
 * Runnable example for ContainerCard.
 */
import { ContainerCard } from '@tetherto/mdk-react-devkit'
import { exampleCard } from '../container-fixtures.example'

export const ContainerCardExample = () => (
  <ContainerCard
    card={exampleCard}
    href="#/containers/container-1"
    onOpen={() => console.log('open container-1')}
  />
)
