import BookmarksList from '../sidebar/bookmark-select'

export default function BookmarkSubMenu (props: { onClose: () => void }) {
  return (
    <div className='sub-context-menu bookmarks-sub-context-menu'>
      <BookmarksList
        store={window.store}
        onClose={props.onClose}
      />
    </div>
  )
}
