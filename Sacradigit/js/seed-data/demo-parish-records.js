/* The register entries (ParishRecord) behind the demo requests in demo-record-requests.js,
   so "Verify Your Record" on the parishioner side finds these people. Added and removed
   together with the demo requests on seed-mock-certificate-requests.html.

   Andrea Salvador's confirmation is not here: it comes from archive-documents.js (it has a scan).
   Two birthdates are made up for the demo: Eduardo Villaruel's and Gloria Navarro's (the
   requests only give their age). */

const n = (firstName, middleName, lastName) => ({ firstName, middleName, lastName, extension: '' });

const RICARDO = n('Ricardo', 'Domingo', 'Villaruel');
const MARIA_MAIDEN = n('Maria Elena', 'Santos', 'Cruz');
const PARISH = 'Our Lady of Fatima Parish';
const OFFICIANT = 'Rev. Fr. Gregorio M. Santos';

const common = { status: 'digitized', addedByName: 'Parish Office', placeOfEvent: PARISH, officiant: OFFICIANT };

export const DEMO_PARISH_RECORDS = [
  // Baptism
  { ...common, type: 'baptism', fullName: 'Miguel Angelo Cruz Villaruel', dateOfEvent: '2008-06-15', birthdate: '2008-03-05',
    birthplace: 'Pasig City', fatherName: RICARDO, motherName: MARIA_MAIDEN,
    sponsors: [{ name: n('Jose Ramon', 'Santos', 'Cruz'), role: 'Godfather' }, { name: n('Carmela', 'Reyes', 'Cruz'), role: 'Godmother' }] },
  { ...common, type: 'baptism', fullName: 'Sofia Isabel Cruz Villaruel', dateOfEvent: '2012-01-22', birthdate: '2011-09-18',
    birthplace: 'Pasig City', fatherName: RICARDO, motherName: MARIA_MAIDEN,
    sponsors: [{ name: n('Antonio', 'Reyes', 'Cruz'), role: 'Godfather' }, { name: n('Luz', 'Santos', 'Mendoza'), role: 'Godmother' }] },

  // Confirmation
  { ...common, type: 'confirmation', fullName: 'Miguel Angelo Cruz Villaruel', dateOfEvent: '2019-11-30', birthdate: '2008-03-05',
    fatherName: RICARDO, motherName: MARIA_MAIDEN, sponsors: [{ name: n('Jose Ramon', 'Santos', 'Cruz'), role: 'Sponsor' }] },

  // First Communion
  { ...common, type: 'first-communion', fullName: 'Miguel Angelo Cruz Villaruel', dateOfEvent: '2017-05-13', birthdate: '2008-03-05' },
  { ...common, type: 'first-communion', fullName: 'Andrea Nicole Mercado Salvador', dateOfEvent: '2016-05-14', birthdate: '2007-04-03' },

  // Marriage (the register writes "Groom & Bride", the bride under her maiden name)
  { ...common, type: 'marriage', fullName: 'Ricardo Domingo Villaruel & Maria Elena Santos Cruz', dateOfEvent: '2007-02-10' },
  { ...common, type: 'marriage', fullName: 'Danilo Torres Salvador & Rowena Dizon Mercado', dateOfEvent: '2005-11-19' },

  // Death
  { ...common, type: 'death', fullName: 'Eduardo Santos Villaruel', dateOfEvent: '2021-03-14', birthdate: '1941-06-02', placeOfEvent: 'Pasig City' },
  { ...common, type: 'death', fullName: 'Gloria Torres Navarro', dateOfEvent: '2023-09-02', birthdate: '1947-04-19', placeOfEvent: 'Taguig City' },
];
