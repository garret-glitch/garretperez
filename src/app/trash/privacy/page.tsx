export const metadata = { title: 'Trash Can Reminder — Privacy Policy' }

const h2: React.CSSProperties = { fontSize: 18, margin: '28px 0 8px', color: 'var(--gold)' }
const p: React.CSSProperties = { fontSize: 16, lineHeight: 1.65, margin: '0 0 12px', color: 'var(--text-1)' }

export default function TrashPrivacy() {
  return (
    <div className="body-text" style={{ maxWidth: 700, margin: '0 auto', padding: '32px 18px 80px', color: 'var(--text-1)' }}>
      <h1 style={{ fontSize: 26, color: 'var(--gold)', margin: '0 0 6px' }}>Trash Can Reminder — Privacy Policy</h1>
      <p style={{ ...p, color: 'var(--text-2)' }}>Applies to the Trash Can web app at garretperez.com/trash and the Trash Can Reminder Android app. Last updated: December 2, 2026.</p>

      <h2 style={h2}>The short version</h2>
      <p style={p}>There are no accounts, emails, names or ads. A family gets two secret links (one for parents, one for kids). The Android app uses your location <b>only on your phone</b>, to notice when you arrive home. Your location is never sent to us or to anyone else.</p>

      <h2 style={h2}>What we store on our server</h2>
      <p style={p}>For each family: the trash pickup day(s), the family&apos;s timezone, the last 30 times someone tapped &ldquo;Put it OUT&rdquo; or &ldquo;Put it AWAY&rdquo; (with the time), and secret keys — stored only as one-way hashes (plus an encrypted copy of the kid key so a parent can show the kid link again). If someone turns on browser notifications, the notification address for that device is stored encrypted. We do not collect names, email addresses, phone numbers, advertising IDs or location.</p>

      <h2 style={h2}>The Android app and location</h2>
      <p style={p}>The app asks for location access — including &ldquo;Allow all the time&rdquo; — for one purpose: a &ldquo;home fence.&rdquo; You stand at home and tap &ldquo;Set home.&rdquo; The app saves that spot in its private storage on your phone and asks Google Play services to watch a circle of about 250 metres around it. When your phone enters the circle on trash day, the app reminds you to put the can out or away.</p>
      <p style={p}>Your coordinates stay on your phone. The app never uploads them and does not share them with us, with advertisers or with anyone else. The only thing the app sends to our server is the family&apos;s secret kid key, to ask &ldquo;is it trash day and is the can still not done?&rdquo; Turn the fence off in the app at any time, or uninstall the app, and the saved spot is removed. Google Play services, which provides the geofencing feature, is governed by Google&apos;s own privacy policy.</p>
      <p style={p}>The app also asks for permission to show notifications (for the reminder) and to run after the phone restarts (so the fence is put back — Android clears geofences on reboot).</p>

      <h2 style={h2}>Children</h2>
      <p style={p}>The app is meant for parents to set up and for their children to use on the family&apos;s trash chore. We do not collect personal information from anyone, including children. A parent can delete the whole family and all its data at any time from the parent link (Setup → Delete my family &amp; all data).</p>

      <h2 style={h2}>Keeping data</h2>
      <p style={p}>Data is kept until a parent deletes the family. Security measures include hashed keys, encrypted notification addresses, per-family separation of data and rate limiting.</p>

      <h2 style={h2}>Contact</h2>
      <p style={p}>Questions or deletion requests (for example if you lost your parent link): <a href="mailto:garret.p92@gmail.com" style={{ color: 'var(--gold)' }}>garret.p92@gmail.com</a>.</p>
    </div>
  )
}
