'use client';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import {
	Card,
	CardContent,
	CardDescription,
	CardFooter,
	CardHeader,
	CardTitle
} from '@/components/ui/card';
import { Mail } from 'lucide-react';
import { client } from '@/lib/client';
import { useFormStatus } from 'react-dom';

function GithubIcon({ className }: { className?: string }) {
	return (
		<svg
			className={className}
			xmlns="http://www.w3.org/2000/svg"
			viewBox="0 0 24 24"
			fill="currentColor"
			aria-hidden="true"
		>
			<path
				d="M12 0C5.374 0 0 5.373 0 12c0 5.302 3.438 9.8 8.207 11.387.599.111.793-.261.793-.577v-2.234c-3.338.726-4.033-1.416-4.033-1.416-.546-1.387-1.333-1.756-1.333-1.756-1.089-.745.083-.729.083-.729 1.205.084 1.839 1.237 1.839 1.237 1.07 1.834 2.807 1.304 3.492.997.107-.775.418-1.305.762-1.604-2.665-.305-5.467-1.334-5.467-5.931 0-1.311.469-2.381 1.236-3.221-.124-.303-.535-1.524.117-3.176 0 0 1.008-.322 3.301 1.23A11.509 11.509 0 0112 5.803c1.02.005 2.047.138 3.006.404 2.291-1.552 3.297-1.23 3.297-1.23.653 1.653.242 2.874.118 3.176.77.84 1.235 1.911 1.235 3.221 0 4.609-2.807 5.624-5.479 5.921.43.372.823 1.102.823 2.222v3.293c0 .319.192.694.801.576C20.566 21.797 24 17.3 24 12c0-6.627-5.373-12-12-12z"
			/>
		</svg>
	);
}

export default function LoginPage() {
	return (
		<div className="flex items-center justify-center">
			<Card className="w-full max-w-md border-none bg-white shadow-none  rounded-lg">
				<CardHeader className="space-y-1 ">
					<CardTitle className="text-3xl font-bold text-center text-gray-800">Login</CardTitle>
					<CardDescription className="text-center text-gray-600">
						Choose your preferred login method
					</CardDescription>
				</CardHeader>
				<CardContent className="grid gap-4">
					<form
						action={async () => {
							await client.signIn.social({
								provider: 'google',
								callbackURL: '/connect-telegram'
							});
						}}
					>
						<LoginButton
							type="submit"
							variant="outline"
							className="w-full hover:bg-gray-100 hover:text-black transition duration-200"
						>
							<Mail className="mr-2 h-4 w-4" />
							Login with Google
						</LoginButton>
					</form>
					<form
						action={async () => {
							await client.signIn.social({
								provider: 'github',
								callbackURL: '/connect-telegram'
							});
						}}
					>
						<LoginButton
							type="submit"
							variant="outline"
							className="w-full hover:text-black hover:bg-gray-100 transition duration-200"
						>
							<GithubIcon className="mr-2 h-4 w-4" />
							Login with GitHub
						</LoginButton>
					</form>
				</CardContent>
				<CardFooter className="flex flex-col items-center">
					<p className="mt-2 text-xs text-center text-gray-500">
						By logging in, you agree to our
						<Link href="/terms" className="underline ml-1 text-blue-600 hover:text-blue-800">
							Terms of Service
						</Link>{' '}
						and{' '}
						<Link href="/privacy" className="underline text-blue-600 hover:text-blue-800">
							Privacy Policy
						</Link>
					</p>
				</CardFooter>
			</Card>
		</div>
	);
}

interface LoginnButtonProps extends React.ComponentProps<typeof Button> {}
function LoginButton({ children, ...props }: LoginnButtonProps) {
	const { pending } = useFormStatus();
	return (
		<Button disabled={pending} {...props} type="submit">
			{pending ? 'please wait' : children}
		</Button>
	);
}

export { LoginButton as CustomButton };
