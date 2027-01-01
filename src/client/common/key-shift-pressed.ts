type ShiftEvent = { type?: string, shiftKey: boolean } | { type: string, shiftKey?: never }

export default (event: ShiftEvent): boolean => event.shiftKey === true
