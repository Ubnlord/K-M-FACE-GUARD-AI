# K-M FACE GUARD AI

Privacy-first image reuse and impersonation-risk review.

## Current MVP
- Responsive React + TypeScript interface.
- Browser-only image processing: validates JPEG, PNG and WebP up to 5 MB, previews locally, detects visible face regions with MediaPipe, draws local face boxes and confidence estimates, and calculates a 64-bit perceptual fingerprint.
- Optional authenticated history in Supabase stores the fingerprint and file metadata only; the original image is never uploaded.
- Users can compare a new image against their own saved fingerprints and remove their own history.
- Face detection runs in the browser using a downloadable MediaPipe model and WASM runtime; the source image is not sent to our Supabase backend. The model assets are fetched from their public hosting providers on first use.
- No face identification, biometric identity matching, web crawling, or claims that an image proves fraud.

## Requirements
- Node.js 20.19+ or 22.12+
- Supabase project with the migration in `supabase/migrations/202611300001_create_private_image_check_history.sql` applied.
- Supabase URL and publishable key in local `.env.local`.

## Local development
```sh
npm install
cp .env.example .env.local
npm run dev
```

Set:
```env
VITE_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
```

The publishable key is designed for browser use. Never use a Supabase secret/service_role key in this app.

## Supabase
Run the SQL migration in Supabase SQL Editor. The `image_checks` table has RLS policies restricting records to their owner. No Storage bucket is needed because uploaded files are processed locally and discarded when the page is closed.

## Important limitations
Face detection locates likely visible face regions in one image. It does not identify a person or compare faces across different photographs. A perceptual hash finds exact or near-duplicate images. It cannot find different photographs of the same person, prove an account is fake, or search the internet. A matching fingerprint is a review signal, not proof of wrongdoing. Do not upload images without appropriate rights/consent.

## Scripts
- `npm run dev`
- `npm run typecheck`
- `npm run build`

## Privacy
Only the image fingerprint, filename, MIME type, size, consent flag and timestamp are saved for signed-in users. The source image is not sent to Supabase.
