import { clearContacts, clearContactsNotOwnedBy, loadContacts, saveContacts, validateContact } from './contacts'

describe('emergency contacts storage', () => {
  it('is empty before anything is saved', () => {
    expect(loadContacts()).toEqual({ senderName: '', contacts: [] })
  })

  it('saves a versioned record and loads it back', () => {
    saveContacts({ senderName: 'Asha', contacts: [{ name: 'Ravi', phone: '+919812345678' }] })
    expect(JSON.parse(localStorage.getItem('saathi.emergencyContacts')!)).toEqual({ v: 1, senderName: 'Asha', contacts: [{ name: 'Ravi', phone: '+919812345678' }] })
    expect(loadContacts().contacts).toHaveLength(1)
  })

  it('ignores damaged or unknown data instead of throwing', () => {
    for (const raw of ['not json', '{"v":2,"contacts":[]}', '{"v":1,"senderName":"A","contacts":[{"name":1,"phone":"x"},{"name":"Ravi","phone":"+919812345678"}]}']) {
      localStorage.setItem('saathi.emergencyContacts', raw)
      expect(() => loadContacts()).not.toThrow()
    }
    expect(loadContacts().contacts).toEqual([{ name: 'Ravi', phone: '+919812345678' }]) // the valid row of the last record survives
  })

  it('keeps at most 3 contacts when loading', () => {
    const contacts = ['6', '7', '8', '9'].map((d) => ({ name: `C${d}`, phone: `+91${d}000000000` }))
    localStorage.setItem('saathi.emergencyContacts', JSON.stringify({ v: 1, senderName: 'Asha', contacts }))
    expect(loadContacts().contacts).toHaveLength(3)
  })

  it('clears everything', () => {
    saveContacts({ senderName: 'Asha', contacts: [{ name: 'Ravi', phone: '+919812345678' }] })
    clearContacts()
    expect(localStorage.getItem('saathi.emergencyContacts')).toBeNull()
  })
})

describe('validateContact', () => {
  const existing = [{ name: 'Ravi', phone: '+919812345678' }]
  it('accepts a name and a 10-digit Indian mobile number', () => {
    expect(validateContact('Meera', '9876543210', existing)).toBeNull()
  })
  it('needs a name of 1 to 40 characters', () => {
    expect(validateContact('  ', '9876543210', existing)).toMatch(/name/i)
    expect(validateContact('x'.repeat(41), '9876543210', existing)).toMatch(/40/)
    expect(validateContact('x'.repeat(40), '9876543210', existing)).toBeNull()
  })
  it('needs a valid mobile number', () => {
    expect(validateContact('Meera', '12345', existing)).toMatch(/10-digit/)
    expect(validateContact('Meera', '5876543210', existing)).toMatch(/6, 7, 8 or 9/)
  })
  it('refuses a number that is already saved and a fourth contact', () => {
    expect(validateContact('Ravi 2', '9812345678', existing)).toMatch(/already/)
    const three = ['6', '7', '8'].map((d) => ({ name: d, phone: `+91${d}000000000` }))
    expect(validateContact('Meera', '9876543210', three)).toMatch(/up to 3/)
  })
})

describe('whose contacts they are', () => {
  const ravi = [{ name: 'Ravi', phone: '+919812345678' }]
  it('stores and loads the owner', () => {
    saveContacts({ userId: 'u1', senderName: 'Asha', contacts: ravi })
    expect(JSON.parse(localStorage.getItem('saathi.emergencyContacts')!)).toMatchObject({ v: 1, userId: 'u1' })
    expect(loadContacts().userId).toBe('u1')
  })
  it('keeps them when the same person signs in again', () => {
    saveContacts({ userId: 'u1', senderName: 'Asha', contacts: ravi })
    clearContactsNotOwnedBy('u1')
    expect(loadContacts().contacts).toEqual(ravi)
  })
  it('removes them when a different person signs in', () => {
    saveContacts({ userId: 'u1', senderName: 'Asha', contacts: ravi })
    clearContactsNotOwnedBy('u2')
    expect(localStorage.getItem('saathi.emergencyContacts')).toBeNull()
  })
  it('removes contacts of unknown owner too, since they cannot be trusted to be this person\'s', () => {
    saveContacts({ senderName: 'Asha', contacts: ravi })
    clearContactsNotOwnedBy('u1')
    expect(localStorage.getItem('saathi.emergencyContacts')).toBeNull()
  })
  it('does nothing when there are none', () => {
    expect(() => clearContactsNotOwnedBy('u1')).not.toThrow()
  })
})
