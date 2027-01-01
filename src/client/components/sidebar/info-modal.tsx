import {
  GithubOutlined,
  GlobalOutlined,
  HighlightOutlined,
  HomeOutlined,
  UserOutlined,
  InfoCircleOutlined,
  AlignLeftOutlined,
  BugOutlined,
  HeartOutlined,
  CloudOutlined
} from '@ant-design/icons'
import { Tabs, Button, type TabsProps } from 'antd'
import Modal from '../common/modal'
import ExternalLink from '../common/external-link'
import RunningTime from './app-running-time'
import { auto } from '@electerm/manate/react'
import { useEffect, useState } from 'react'
import type { ClientStore } from '../../types/platform'
import type { Dictionary } from '../../types/ipc'

import {
  logoPath2,
  packInfo,
  infoTabs
} from '../../common/constants'
import { checkSkipSrc } from '../../common/check-skip-src'
import './info.styl'

const e = window.translate

type Entry = [string, string | undefined]
type Props = Pick<ClientStore, 'installSrc' | 'upgradeInfo' | 'infoModalTab' | 'commandLineHelp'>

function Details ({ entries }: { entries: Entry[] }) {
  return (
    <dl className='info-details'>
      {entries.map(([key, value]) => (
        <div key={key}>
          <dt>{key}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  )
}

function Environment () {
  const [env, setEnv] = useState<Dictionary>({})
  useEffect(() => {
    window.pre.runGlobalAsync('getEnv').then(setEnv)
  }, [])
  return <Details entries={Object.entries({ ...window.pre.versions, ...env })} />
}

function formatOSValue (value: string) {
  try {
    const parsed: unknown = JSON.parse(value)
    return typeof parsed === 'object' ? JSON.stringify(parsed, null, 2) : String(parsed)
  } catch {
    return value
  }
}

function OSInfo () {
  const [entries] = useState(() => window.pre.osInfo().map<Entry>(({ k, v }) => [k, formatOSValue(v)]))
  return <Details entries={entries} />
}

export default auto(function InfoModal ({ installSrc, upgradeInfo, infoModalTab, commandLineHelp }: Props) {
  const {
    name,
    version,
    devDependencies,
    dependencies,
    languageRepo,
    privacyNoticeLink,
    author: {
      name: authorName,
      email,
      url: authorUrl
    },
    homepage,
    bugs: {
      url: bugReportLink
    },
    releases: releaseLink,
    sponsorLink,
    docsLink
  } = packInfo
  const electermOnline = 'https://cloud.electerm.org'
  const link = releaseLink.replace('/releases', '')
  const logoMask = `url("${logoPath2}")`
  const aboutRows = [
    { icon: <HomeOutlined />, title: e('homepage'), to: homepage },
    { icon: <GithubOutlined />, title: 'GitHub', to: link },
    { icon: <HighlightOutlined />, title: e('changeLog'), to: releaseLink },
    { icon: <AlignLeftOutlined />, title: 'Docs', to: docsLink },
    { icon: <BugOutlined />, title: e('bugReport'), to: bugReportLink },
    { icon: <GlobalOutlined />, title: `${e('language')} repo`, to: languageRepo },
    { icon: <CloudOutlined />, title: 'electerm Online', to: electermOnline },
    { icon: <HeartOutlined />, title: e('sponsorElecterm'), to: sponsorLink },
    { icon: <UserOutlined />, title: authorName, sub: email, to: authorUrl },
    { icon: <InfoCircleOutlined />, title: e('privacyNotice'), to: privacyNoticeLink }
  ]
  const { checkingRemoteVersion, upgrading, noUpdateMessage, noUpdateMessageExpires } = upgradeInfo
  const items: NonNullable<TabsProps['items']> = [
    {
      key: infoTabs.info,
      label: e('about'),
      children: (
        <>
          <header className='info-hero'>
            <div className='info-brand'>
              <span className='info-logo'>
                <span role='img' aria-label={name} style={{ WebkitMaskImage: logoMask, maskImage: logoMask }} />
              </span>
              <small>{version}</small>
            </div>
            <p>{e('desc')}</p>
            <div className='info-meta'>
              <RunningTime />
              {installSrc && <span><InfoCircleOutlined /> {installSrc}</span>}
            </div>
          </header>
          <div className='info-links'>
            {aboutRows.map(({ icon, title, sub, to }) => (
              <ExternalLink key={to} to={to}>
                {icon}
                <span className='info-link-label'>
                  <strong>{title}</strong>
                  <small className='block elli'>{sub || to.replace(/^https?:\/\//, '').replace(/\/+$/, '')}</small>
                </span>
              </ExternalLink>
            ))}
          </div>
          {!window.et.disableUpgradeCheck && !checkSkipSrc(installSrc) && (
            <div className='info-update'>
              <Button
                type='primary'
                loading={checkingRemoteVersion || upgrading}
                onClick={() => window.store.onCheckUpdate(true)}
              >
                {e('checkForUpdate')}
              </Button>
              {noUpdateMessage && Date.now() < (noUpdateMessageExpires ?? 0) && (
                <span role='status' className='update-msg'>{noUpdateMessage}</span>
              )}
            </div>
          )}
        </>
      )
    },
    {
      key: infoTabs.deps,
      label: e('dependencies'),
      children: <Details entries={Object.entries({ ...devDependencies, ...dependencies })} />
    },
    {
      key: infoTabs.env,
      label: e('env'),
      children: <Environment />
    },
    {
      key: infoTabs.os,
      label: e('os'),
      children: <OSInfo />
    }
  ]

  if (!window.et.isWebApp) {
    items.push({
      key: infoTabs.cmd,
      label: e('commandLineUsage'),
      children: (
        <pre>
          <code>{commandLineHelp}</code>
        </pre>
      )
    })
  }

  return (
    <Modal
      open
      title={`${e('about')} ${name}`}
      width={720}
      wrapClassName='info-modal'
      onCancel={() => { window.store.showInfoModal = false }}
    >
      <Tabs
        className='about-wrap'
        activeKey={infoModalTab}
        onChange={key => {
          const tab = Object.values(infoTabs).find(tab => tab === key)
          if (tab) window.store.infoModalTab = tab
        }}
        items={items}
      />
    </Modal>
  )
})
