// bookmark select tree (copied from legacy)
import createTitle from '../../../common/create-title'
import buildMap from '../../../common/build-map.ts'
import { mapBookmarkGroupTree } from '../../../common/bookmark-group-tree.ts'
import { loadedBookmarkGroups } from './bookmark-group-tree-format.ts'
import { TreeSelect, type TreeSelectProps } from 'antd'
import type { BookmarkGroup, DataId } from '../../../common/bookmark-types'
import type { Bookmark } from '../../../store/init-state'
import type { BookmarkDefaults } from '../../../types/bookmark-form'

const e = window.translate

const hoppingProps = [
  'host',
  'port',
  'username',
  'password',
  'privateKey',
  'privateKeyPath',
  'passphrase',
  'certificate',
  'certificatePath',
  'authType',
  'profile',
  'sshAgent',
  'useSshAgent',
  'agentIdentity',
  'identityFiles',
  'identitiesOnly',
  'kex',
  'serverHostKey',
  'cipher',
  'hmac',
  'compress'
] as const satisfies readonly (keyof BookmarkDefaults)[]

type HopKey = typeof hoppingProps[number]
type HopFields = Pick<BookmarkDefaults, HopKey>

interface Props {
  bookmarks: readonly (Bookmark & HopFields)[]
  bookmarkGroups: readonly (BookmarkGroup | string)[]
  onSelect: (hop: HopFields & { bookmarkId: DataId }) => void
}

interface BookmarkNode {
  key: DataId
  value: DataId
  title?: string
  selectable?: false
  children?: BookmarkNode[]
}

function buildTreeData (bookmarkGroups: Props['bookmarkGroups'], bookmarkMap: ReadonlyMap<DataId, Bookmark>) {
  const groups = loadedBookmarkGroups(bookmarkGroups)
  return mapBookmarkGroupTree<BookmarkGroup, BookmarkNode>(groups, {
    mapBookmark: id => {
      const x = bookmarkMap.get(id)
      if (!x) return null
      return { value: x.id, key: x.id, title: createTitle(x) }
    },
    mapGroup: (group, children) => {
      // a category with nothing under it is not a useful place to jump to
      if (!children.length) return null
      return {
        title: group.title,
        value: group.id,
        key: group.id,
        selectable: false, // Make categories non-selectable
        children
      }
    }
  })
}

export default function BookmarkSelect (props: Props) {
  const { bookmarks, bookmarkGroups } = props
  const tree = buildMap(bookmarks)

  function onSelect (id: DataId) {
    const item = tree.get(id)
    if (item) {
      const selected: HopFields = {}
      hoppingProps.forEach(<K extends HopKey>(k: K) => {
        if (item[k] !== undefined) {
          selected[k] = item[k]
        }
      })
      props.onSelect({ ...selected, bookmarkId: item.id })
    }
  }

  const treeData = buildTreeData(bookmarkGroups, tree)
  const treeProps: TreeSelectProps<DataId, BookmarkNode> = {
    treeData,
    onChange: onSelect,
    placeholder: e('chooseFromBookmarks'),
    showSearch: true,
    value: undefined,
    filterTreeNode (inputValue, treeNode) {
      if (treeNode.selectable === false || typeof treeNode.title !== 'string') return false
      return treeNode.title.toLowerCase().includes(inputValue.toLowerCase())
    }
  }
  return (
    <TreeSelect<DataId, BookmarkNode> {...treeProps} />
  )
}
