import BookmarkSelect from './bookmark-select'

export default function BookmarkPanel () {
  return (
    <div className='sidebar-panel-bookmarks'>
      <div className='sidebar-inner'>
        <BookmarkSelect store={window.store} from='sidebar' />
      </div>
    </div>
  )
}
