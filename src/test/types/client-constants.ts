import { connectionMap, authTypeMap, statusMap, type ConnectionType } from '../../client/common/constants/connection.ts'
import { splitMap, splitConfig, splitMapDesc, paneMap, type SplitLayout } from '../../client/common/constants/layout.ts'
import { commonLineEndings, commonRxLineEndings } from '../../client/common/constants/serial.ts'
import { rendererTypes } from '../../client/common/constants/terminal.ts'
import { typeMap, fileActions, type SftpOperation } from '../../client/common/constants/transfer.ts'

connectionMap.ssh satisfies 'ssh'
connectionMap['electerm-remote'] satisfies ConnectionType
authTypeMap.privateKey satisfies 'privateKey'
statusMap.processing satisfies 'processing'
paneMap.terminal satisfies 'terminal'
rendererTypes.webGL satisfies 'webGL'
typeMap.remote satisfies 'remote'
fileActions.skipAll satisfies 'skipAll'
commonLineEndings[0].value satisfies '\r'
commonRxLineEndings[0].value satisfies 'none'
'listPage' satisfies SftpOperation

declare const layout: SplitLayout
splitConfig[layout].children.toFixed()
splitMap.c2x2 satisfies 'c2x2'
splitMapDesc[splitMap.c2x2] satisfies 'grid2x2'
// @ts-expect-error A split layout has to exist in both tables.
splitMap.c4.toUpperCase()
// @ts-expect-error The host exposes only listed SFTP operations.
'listAll' satisfies SftpOperation
