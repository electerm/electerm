interface FollowProps {
  cwd?: string
  sftpPathFollowSsh?: boolean
}

/**
 * The SFTP pane should move when path following is switched on, even if the
 * shell cwd was already known before the button was clicked, and whenever the
 * cwd changes while follow remains enabled.
 *
 * @returns {string} the path to navigate to, or '' for no navigation
 */
export function getFollowCwdUpdate (prevProps: FollowProps = {}, props: FollowProps = {}) {
  const cwd = props.cwd
  if (!props.sftpPathFollowSsh || !cwd) {
    return ''
  }
  const enabledNow = !prevProps.sftpPathFollowSsh
  const cwdChanged = prevProps.cwd !== cwd
  return enabledNow || cwdChanged ? cwd : ''
}
