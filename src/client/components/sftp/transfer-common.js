import createTitle from '../../common/create-title'

export function createTransferProps (props) {
  return {
    // transfer entries keep the stable session name, not the live OSC title
    title: createTitle(props.tab, false, false),
    tabId: props.tab.id
  }
}
