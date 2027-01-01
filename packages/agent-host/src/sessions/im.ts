import { cancelImConfirmation, issueImSecret, startImSecret } from '@gugu/agent-store/interaction/im-events'
import { createSqliteAgentAdmission } from '../sqlite/admission.js'
import { readDelegatedPromptBindings } from '@gugu/agent-store/subagent/delegated-bindings'
import { admitDesktopImEvent as admit, prepareDesktopImEvent as prepare,
  desktopImPrompt as prompt, readDesktopImCancellationTarget as target } from '@gugu/core/im/desktop-inbox'

export const admitDesktopImEvent = admit.bind(null, { createSqliteAgentAdmission, cancelImConfirmation })
export const readDesktopImCancellationTarget = target.bind(null, { createSqliteAgentAdmission })
export const prepareDesktopImEvent = prepare.bind(null, { readDelegatedPromptBindings, issueImSecret, startImSecret })
export const desktopImPrompt = prompt.bind(null, { readDelegatedPromptBindings, issueImSecret, startImSecret })
