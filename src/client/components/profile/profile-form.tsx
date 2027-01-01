import { PureComponent } from 'react'
import ProfileCommandForm, { type ProfileProps } from './profile-form-elem'
import { LoadingOutlined } from '@ant-design/icons'

export default class ProfileFormIndex extends PureComponent<ProfileProps> {
  declare timer?: ReturnType<typeof setTimeout>

  state = {
    ready: false
  }

  componentDidMount () {
    this.timer = setTimeout(() => {
      this.setState({
        ready: true
      })
    }, 0)
  }

  componentWillUnmount () {
    clearTimeout(this.timer)
  }

  render () {
    const { ready } = this.state
    if (!ready) {
      return (
        <div className='pd3 aligncenter'>
          <LoadingOutlined />
        </div>
      )
    }
    return <ProfileCommandForm {...this.props} />
  }
}
