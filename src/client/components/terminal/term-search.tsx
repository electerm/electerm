import { Component } from '@electerm/manate/react/class-components'
import type { ChangeEvent, MouseEvent } from 'react'
import {
  Input,
  type InputRef,
  Tooltip
} from 'antd'
import {
  ArrowLeftOutlined,
  ArrowRightOutlined,
  CloseCircleOutlined
} from '@ant-design/icons'
import { MatchCaseIcon } from '../icons/match-case'
import { MatchWholWordIcon } from '../icons/match-whole-word'
import { RegularExpIcon } from '../icons/regular-exp'
import classNames from 'classnames'
import copy from 'json-deep-copy'
import { debounce } from 'lodash-es'
import { refsStatic, getTerminalRef } from '../common/ref'
import type { StoreTab } from '../../store/init-state'
import type { ClientStore } from '../../types/platform'
import './term-search.styl'

const e = window.translate

/**
 * A keystroke here used to run a full highlight pass, which costs
 * matches x the length of the logical line each match sits in (#4726). One
 * pass after the typing settles keeps the input responsive; Enter and the
 * prev/next arrows still search immediately.
 */
const searchDebounceMs = 150

interface Props {
  tab: StoreTab
  store: ClientStore
  visible: boolean
}

export default class TermSearch extends Component<Props> {
  searchControls = [{
    id: 'matchCase',
    icon: MatchCaseIcon,
    prop: 'caseSensitive'
  }, {
    id: 'matchWholeWord',
    icon: MatchWholWordIcon,
    prop: 'wholeWord'
  }, {
    id: 'useRegExp',
    icon: RegularExpIcon,
    prop: 'regex'
  }] as const

  searchActions = [{
    id: 'prev',
    icon: ArrowLeftOutlined,
    cls: 'mg1l'
  }, {
    id: 'next',
    icon: ArrowRightOutlined,
    cls: 'mg1l'
  }, {
    id: 'close',
    icon: CloseCircleOutlined,
    cls: 'mg2l'
  }] as const

  runSearchDebounced = debounce((v: string) => this.prev(v), searchDebounceMs)

  focusOnOpen = (input: InputRef | null) => {
    const { store } = this.props
    if (input && store.termSearchFocusPending) {
      // Consume the request once. Switching tabs remounts the open field.
      store.termSearchFocusPending = false
      input.focus({ cursor: 'all' })
    }
  }

  componentDidMount () {
    refsStatic.add('term-search', this)
    if (this.props.store.termSearchOpen && getTerminalRef(this.props.tab.id)?.isViewPaused()) {
      this.close()
    }
  }

  componentWillUnmount () {
    getTerminalRef(this.props.tab.id)?.releaseSearchViewport?.()
    refsStatic.remove('term-search')
    this.runSearchDebounced.cancel()
  }

  toggleSearch = () => {
    const isClosing = this.props.store.termSearchOpen
    window.store.toggleTerminalSearch()
    if (isClosing) {
      setTimeout(window.store.focus, 200)
    }
  }

  prev = (searchTerm?: string | MouseEvent) => {
    this.runSearchDebounced.cancel()
    const { termSearch, termSearchOptions } = this.props.store
    getTerminalRef(this.props.tab.id)
      ?.searchPrev(
        typeof searchTerm === 'string' ? searchTerm : termSearch,
        copy(termSearchOptions)
      )
  }

  next = () => {
    this.runSearchDebounced.cancel()
    getTerminalRef(this.props.tab.id)
      ?.searchNext(
        this.props.store.termSearch,
        copy(this.props.store.termSearchOptions)
      )
  }

  handleChange = (e: ChangeEvent<globalThis.HTMLInputElement>) => {
    const v = e.target.value
    window.store.termSearch = v
    if (!v) {
      // nothing to scan: clearing the highlights can happen right away
      this.runSearchDebounced.cancel()
      this.prev(v)
      return
    }
    this.runSearchDebounced(v)
  }

  clearSearch = () => {
    this.runSearchDebounced.cancel()
    const term = getTerminalRef(this.props.tab.id)
    term?.releaseSearchViewport?.()
    term?.searchAddon?.clearDecorations()
    term?.setState({
      searchResults: [],
      matchIndex: -1
    })
  }

  close = () => {
    this.clearSearch()
    window.store.termSearchOpen = false
  }

  renderSearchAction = (item: TermSearch['searchActions'][number]) => {
    const {
      id,
      icon: Icon,
      cls
    } = item
    const props = {
      onClick: this[id],
      className: 'term-search-act mg1x ' + cls
    }
    return (
      <Icon
        key={id}
        {...props}
      />
    )
  }

  renderMatchData = () => {
    const {
      termSearchMatchCount,
      termSearchMatchIndex
    } = this.props.store
    if (!termSearchMatchCount) {
      return null
    }
    // Only the first `highlightLimit` matches are tracked, so a search that
    // starts from the bottom (findPrevious) often selects a match outside that
    // window and the addon reports index -1. Show the count alone rather than
    // a bogus "(0/100)".
    if (termSearchMatchIndex < 0) {
      return <span className='mg1x'>({termSearchMatchCount}+)</span>
    }
    return <span className='mg1x'>({termSearchMatchIndex + 1}/{termSearchMatchCount})</span>
  }

  renderAfter = () => {
    return (
      <>
        {
          this.renderMatchData()
        }
        {
          this.searchActions.map(this.renderSearchAction)
        }
      </>
    )
  }

  toggle = (prop: TermSearch['searchControls'][number]['prop']) => {
    const {
      termSearchOptions
    } = this.props.store
    const v = termSearchOptions[prop]
    window.store.setTermSearchOption({
      [prop]: !v
    })
    this.next()
  }

  renderSearchControl = (item: TermSearch['searchControls'][number]) => {
    const {
      id,
      icon: Icon,
      prop
    } = item
    const v = this.props.store.termSearchOptions[prop]
    const cls = classNames('term-search-opt-icon', {
      'term-search-on': v
    })
    return (
      <Tooltip
        key={id}
        title={e(id)}
      >
        <Icon
          className={cls}
          onClick={() => this.toggle(prop)}
        />
      </Tooltip>
    )
  }

  renderSuffix = () => {
    return (
      <>
        {
          this.searchControls.map(this.renderSearchControl)
        }
      </>
    )
  }

  render () {
    const { termSearchOpen, termSearch } = this.props.store
    if (!termSearchOpen || !this.props.visible) {
      return null
    }
    const props = {
      value: termSearch,
      className: 'iblock',
      onChange: this.handleChange,
      suffix: <>{this.renderSuffix()} {this.renderAfter()}</>,
      onPressEnter: this.next
    }
    return (
      <div className='term-search-wrap'>
        <Input
          ref={this.focusOnOpen}
          {...props}
        />
      </div>
    )
  }
}
