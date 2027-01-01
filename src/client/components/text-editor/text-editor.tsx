/**
 * default text editor for remote file
 */

import { PureComponent } from 'react'
import TextEditorForm from './text-editor-form'
import { Spin } from 'antd'
import Modal from '../common/modal'
import { fileEntryPath } from '../../common/resolve'
import { refsStatic, refs } from '../common/ref'
import { takePendingTextEditorData, type EditorRequest } from './open-text-editor'

const e = window.translate

interface State {
  text: string
  path: string
  file: EditorRequest['file'] | null
  id: EditorRequest['id'] | ''
  tabId?: string
  loading: boolean
}

export default class TextEditor extends PureComponent<{}, State> {
  state: State = {
    text: '',
    path: 'loading...',
    file: null,
    id: '',
    loading: true
  }

  componentDidMount () {
    refsStatic.add('text-editor', this)
    // editor may be mounted by an open request,
    // consume the pending data now
    const data = takePendingTextEditorData()
    if (data) {
      this.openEditor(data)
    }
  }

  componentWillUnmount () {
    // the entry can be unmounted (a failed chunk load releases the mount
    // latch); without this a later request would find this dead instance and
    // call openEditor on it, so the modal would never show up
    refsStatic.remove('text-editor')
  }

  setStateProxy = <K extends keyof State> (state: Pick<State, K>, cb?: () => void) => {
    if ('file' in state && typeof state.file !== 'undefined') {
      window.store.showEditor = !!state.file
    }
    return this.setState(state, cb)
  }

  openEditor = (data: EditorRequest | { id: '', file: null }) => {
    this.setStateProxy(data)
    if (data.id && data.file) {
      this.fetchText(data)
    } else if (data.id === '') {
      this.cancel()
    }
  }

  editWithSystemEditorDone = (data: { id: EditorRequest['id'], text: string }) => {
    if (data.text === this.state.text) {
      this.setStateProxy({ id: data.id })
      return
    }
    this.setStateProxy(data, this.doSubmit)
  }

  fetchText = async ({
    id, file
  }: EditorRequest) => {
    this.setStateProxy({
      loading: true
    })
    const { type } = file
    const p = fileEntryPath(file)
    this.setStateProxy({
      path: p
    })
    const fileRef = id && refs.get(id)
    if (!fileRef) {
      return
    }
    const text = await fileRef.fetchEditorText(p, type)
    this.setStateProxy({
      text,
      loading: false
    })
  }

  doSubmit = () => {
    this.handleSubmit({
      text: this.state.text
    }, true)
  }

  handleSubmit = async (res: { text: string }, force = false) => {
    this.setStateProxy({
      loading: true
    })
    if (!force && res.text === this.state.text) {
      return this.cancel()
    }
    const {
      path,
      file,
      id
    } = this.state
    if (!file) return
    const { type, mode } = file
    const fileRef = id && refs.get(id)
    if (!fileRef) {
      return
    }
    await fileRef.onSubmitEditFile(mode, type, path, res.text, force)
  }

  editWith = () => {
    this.setStateProxy({
      loading: true
    })
    const {
      id, text
    } = this.state
    const fileRef = id && refs.get(id)
    if (!fileRef) {
      return
    }
    fileRef.editWithSystemEditor(text)
  }

  editWithCustom = async (editorCommand: string) => {
    this.setStateProxy({
      loading: true
    })
    const {
      id, text
    } = this.state
    const fileRef = id && refs.get(id)
    if (!fileRef) {
      return
    }
    await fileRef.editWithCustomEditor(text, editorCommand)
      .catch(err => {
        this.setStateProxy({ loading: false })
        window.store.onError(err)
      })
  }

  cancel = () => {
    this.setStateProxy({
      id: '',
      file: null
    })
    if (this.state.id) refs.get(this.state.id)?.removeFileEditEvent()
  }

  render () {
    const {
      file,
      path,
      loading,
      text
    } = this.state
    if (!file) {
      return null
    }
    const title = `${e('edit')} ${e('remote')} ${e('file')}: ${path}`
    const propsAll = {
      className: 'file-edit-modal',
      footer: null,
      title,
      maskClosable: false,
      onCancel: this.cancel,
      width: '90%',
      open: true
    }
    const pops = {
      submit: this.handleSubmit,
      text,
      path,
      cancel: this.cancel,
      editWith: this.editWith,
      editWithCustom: this.editWithCustom
    }
    return (
      <Modal
        {...propsAll}
      >
        <Spin
          spinning={loading}
          classNames={{ root: 'file-edit-spin', container: 'file-edit-spin-content' }}
        >
          <TextEditorForm
            {...pops}
          />
        </Spin>
      </Modal>
    )
  }
}
