import { redirect } from 'next/navigation';

export default function AddAddressRedirect() {
  redirect('/profile');
}
