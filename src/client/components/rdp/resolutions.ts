import type { RemoteSessionProps } from '../../types/remote-session'

export type Resolution = RemoteSessionProps['resolutions'][number]
export type Dimensions = Pick<Resolution, 'width' | 'height'>

export const fixedResolutions: (Resolution & { readonly: true })[] = [
  {
    id: 'res-1024x768',
    width: 1024,
    height: 768,
    readonly: true
  },
  {
    id: 'res-1280x720',
    width: 1280,
    height: 720,
    readonly: true
  },
  {
    id: 'res-1280x800',
    width: 1280,
    height: 800,
    readonly: true
  },
  {
    id: 'res-1280x1024',
    width: 1280,
    height: 1024,
    readonly: true
  },
  {
    id: 'res-1366x768',
    width: 1366,
    height: 768,
    readonly: true
  },
  {
    id: 'res-1440x900',
    width: 1440,
    height: 900,
    readonly: true
  },
  {
    id: 'res-1600x900',
    width: 1600,
    height: 900,
    readonly: true
  },
  {
    id: 'res-1600x1200',
    width: 1600,
    height: 1200,
    readonly: true
  },
  {
    id: 'res-1920x1080',
    width: 1920,
    height: 1080,
    readonly: true
  },
  {
    id: 'res-1920x1200',
    width: 1920,
    height: 1200,
    readonly: true
  },
  {
    id: 'res-1920x1440',
    width: 1920,
    height: 1440,
    readonly: true
  },
  {
    id: 'res-2560x1440',
    width: 2560,
    height: 1440,
    readonly: true
  },
  {
    id: 'res-2560x1600',
    width: 2560,
    height: 1600,
    readonly: true
  },
  {
    id: 'res-2560x1920',
    width: 2560,
    height: 1920,
    readonly: true
  },
  {
    id: 'res-3840x2160',
    width: 3840,
    height: 2160,
    readonly: true
  },
  {
    id: 'res-3840x2400',
    width: 3840,
    height: 2400,
    readonly: true
  },
  {
    id: 'res-5120x2880',
    width: 5120,
    height: 2880,
    readonly: true
  },
  {
    id: 'res-7680x4320',
    width: 7680,
    height: 4320,
    readonly: true
  }
]

export default [
  {
    id: 'res-auto',
    width: 'auto',
    height: 'auto',
    readonly: true
  } as const,
  ...fixedResolutions
]
