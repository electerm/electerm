import type { AddressBookmark } from './init-state'

function getType (item: Pick<AddressBookmark, 'host'>) {
  return item.host
    ? 'addressBookmarks'
    : 'addressBookmarksLocal'
}

export default {
  addAddressBookmark (item: AddressBookmark) {
    return window.store.addItem(item, getType(item))
  },

  delAddressBookmark (item: Pick<AddressBookmark, 'id' | 'host'>) {
    return window.store.delItem(item, getType(item))
  },

  listAddressBookmark (): AddressBookmark[] {
    const { store } = window
    return [
      ...store.addressBookmarksLocal,
      ...store.addressBookmarks.sort((a, b) => {
        return a.host > b.host ? 1 : -1
      })
    ]
  }
}
