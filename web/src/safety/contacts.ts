import { useMemo, useSyncExternalStore } from 'react'
import { isValidIndianMobile } from '../validation'

const KEY = 'saathi.emergencyContacts'
const CHANGED = 'saathi:contacts'
export const MAX_CONTACTS = 3
const NAME_MAX = 40

/** `phone` is "+91" and 10 digits. Contacts live only on this phone: the server never sees them. */
export interface Contact {
  name: string
  phone: string
}
export interface EmergencyContacts {
  /** Whose contacts these are. Another person who signs in on this phone must not inherit them. */
  userId?: string
  /** The user's first name when the contacts were saved, so SOS can name the sender with no network. */
  senderName: string
  contacts: Contact[]
}

const isContact = (value: unknown): value is Contact =>
  typeof value === 'object' && value !== null && typeof (value as Contact).name === 'string' && /^\+91[6-9]\d{9}$/.test((value as Contact).phone)

function parse(raw: string | null): EmergencyContacts {
  try {
    const data = JSON.parse(raw ?? 'null')
    if (data?.v !== 1 || !Array.isArray(data.contacts)) return { senderName: '', contacts: [] }
    return { userId: typeof data.userId === 'string' ? data.userId : undefined, senderName: typeof data.senderName === 'string' ? data.senderName : '', contacts: data.contacts.filter(isContact).slice(0, MAX_CONTACTS) }
  } catch {
    return { senderName: '', contacts: [] }
  }
}

export const loadContacts = () => parse(localStorage.getItem(KEY))

export function saveContacts(value: EmergencyContacts) {
  localStorage.setItem(KEY, JSON.stringify({ v: 1, ...value }))
  window.dispatchEvent(new Event(CHANGED))
}

export function clearContacts() {
  localStorage.removeItem(KEY)
  window.dispatchEvent(new Event(CHANGED))
}

/**
 * A person signed in: contacts saved by someone else (or by no known person) are removed, so SOS never messages another
 * person's contacts in their name. A session that only expired keeps its contacts until then, so SOS still works.
 */
export function clearContactsNotOwnedBy(userId: string) {
  if (localStorage.getItem(KEY) !== null && loadContacts().userId !== userId) clearContacts()
}

/** An error message, or null when the contact can be added. `digits` is the 10 digits after +91. */
export function validateContact(name: string, digits: string, existing: Contact[]) {
  const trimmed = name.trim()
  if (existing.length >= MAX_CONTACTS) return `You can add up to ${MAX_CONTACTS} contacts.`
  if (!trimmed) return `Enter a name (up to ${NAME_MAX} characters).`
  if (trimmed.length > NAME_MAX) return `The name can be at most ${NAME_MAX} characters.`
  if (digits.length !== 10) return 'Enter a 10-digit mobile number.'
  if (!isValidIndianMobile(digits)) return 'The mobile number must start with 6, 7, 8 or 9.'
  if (existing.some((c) => c.phone === `+91${digits}`)) return 'That number is already in your list.'
  return null
}

function subscribe(callback: () => void) {
  window.addEventListener(CHANGED, callback)
  window.addEventListener('storage', callback)
  return () => {
    window.removeEventListener(CHANGED, callback)
    window.removeEventListener('storage', callback)
  }
}

/** The saved contacts, updated when they change in this tab or another. */
export function useEmergencyContacts() {
  const raw = useSyncExternalStore(subscribe, () => localStorage.getItem(KEY))
  return useMemo(() => parse(raw), [raw])
}
