import { Button } from '@/components/ui/button';
import { useErrorHandler } from '@/hooks/useErrorHandler';
import { TELEGRAM_ERRORS } from '@/lib/consts';
import { User } from '@/lib/types';
import { formatBytes, uploadFiles } from '@/lib/utils';
import { useGlobalModal } from '@/store/global-modal';
import { useGlobalStore } from '@/store/global-store';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { useFormStatus } from 'react-dom';
import Dropzone from 'react-dropzone';
import { RPCError } from 'telegram/errors';
import { CloudUploadIcon, FileIcon, TrashIcon, UploadIcon, XIcon } from './Icons/icons';
import { toast } from 'sonner';

interface DropedFile {
	file: File;
	id: string;
}

export const UploadFiles = ({
	user,
}: {
		user: User;
}) => {
	const router = useRouter();
	const [dropedfiles, setFiles] = useState<DropedFile[]>([]);
	const searchParams = useSearchParams();
	const folderId = searchParams?.get('folderId') ?? null;
	const botRateLimit = useGlobalStore((state) => state.botRateLimit);
	const setUploadProgress = useGlobalStore((state) => state.setUploadProgress);
	const client = useGlobalStore(s => s.client)
	const { closeModal } = useGlobalModal();
	const { handleError } = useErrorHandler();

	const handleDrop = (acceptedFiles: File[]) => {
		const files = acceptedFiles.map((file) => ({
			file,
			id: crypto.randomUUID()
		}));
		setFiles(files);
	};

	const handleSubmit = async (formData: FormData) => {
		if (botRateLimit.isRateLimited) return null;

		if (!client) {
			toast.error('Upload unavailable: missing client');
			return null;
		}

		toast.promise(() => {
			closeModal();
			return uploadFiles(formData, user, setUploadProgress, client, folderId);
		}, {
			loading: 'please wait',
			error: (err) => {
				const handledMessage = handleError(err, {
					silentFallback: true,
					onReconnect: () => window.location.reload()
				});
				if (handledMessage) return handledMessage;
				if (err instanceof RPCError) {
					const knownError = TELEGRAM_ERRORS[err.errorMessage as keyof typeof TELEGRAM_ERRORS];
					if (knownError?.description) return knownError.description;
				}
				return err instanceof Error
					? err.message
					: 'We apologize, but there was an error uploading your files';
			},
			success: 'File Uploaded',
			position: 'top-right',
			finally: () => {
				setUploadProgress(undefined);
				setFiles([]);
				router.refresh();
			}
		})
	};

	if (botRateLimit.isRateLimited) return null;

	return (
		<>
			<div className="bg-red-500 text-white p-4 rounded-md">
				<p>Please do not close the site or refresh the page while uploading files.</p>
			</div>
			<div className="grid gap-6 max-w-xl overflow-x-hidden mx-auto">
				<form
					action={async () => {
						const formData = new FormData();
						if (!dropedfiles.length) return;
						for (const { file } of dropedfiles) {
							formData.append('files', file);
						}
						await handleSubmit(formData);
					}}
				>
					<Dropzone onDrop={handleDrop}>
						{({
							getRootProps,
							getInputProps,
							isDragActive
						}: {
							getRootProps: () => React.HTMLAttributes<HTMLDivElement>;
							getInputProps: () => React.InputHTMLAttributes<HTMLInputElement>;
							isDragActive: boolean;
						}) => (
							<div
								{...getRootProps()}
								className={`flex flex-col items-center justify-center gap-4 px-6 py-12 border-2 border-dashed rounded-lg transition-colors w-full ${isDragActive ? 'border-primary' : 'border-primary-foreground'
									}`}
							>
								<CloudUploadIcon className="w-10 h-10 text-primary" />
								<h3 className="text-2xl font-bold">Upload Files</h3>
								<p className="text-muted-foreground">Drag and drop files here or click to select</p>
								<input
									{...getInputProps()}
									type="file"
									multiple
									name="files"
									className="file-input"
								/>
							</div>
						)}
					</Dropzone>
					<div className="grid gap-4">
						<div className="grid grid-cols-[1fr_auto] items-center gap-4">
							<h4 className="text-lg font-medium">Selected Files</h4>
							<button type="button" className="outline-button" onClick={() => setFiles([])}>
								<span className="flex justify-center items-center">
									<TrashIcon className="w-4 h-4 mr-2" />
									<span> Clear All</span>
								</span>
							</button>
						</div>
						<div className="grid gap-2 my-3 max-h-80 overflow-y-auto">
							{dropedfiles.map(({ file, id }) => (
								<div key={id} className="flex items-center justify-between bg-muted p-4 rounded-md">
									<div className="flex items-center gap-4 max-w-md overflow-x-hidden">
										<FileIcon className="w-6 h-6 text-muted-foreground" />
										<div>
											<div className="font-medium text-clip break-words">{file.name}</div>
											<div className="text-sm text-muted-foreground">{formatBytes(file.size)}</div>
										</div>
									</div>
									<button
										type="button"
										onClick={() => setFiles(dropedfiles.filter((f) => f.id !== id))}
										className="ghost-button"
									>
										<XIcon className="w-4 h-4" />
										<span className="sr-only">Remove</span>
									</button>
								</div>
							))}
						</div>
					</div>
					<UploadButton dropedfiles={dropedfiles} />
				</form>
			</div>
		</>
	);
};

function UploadButton({ dropedfiles }: { dropedfiles: DropedFile[] }) {
	const status = useFormStatus();
	const isDisabled = status.pending || !dropedfiles?.length;

	return (
		<Button disabled={isDisabled} type="submit" className="justify-center">
			<UploadIcon className="w-4 h-4 mr-2" />
			{status.pending ? 'please wait ...' : 'Upload Files'}
		</Button>
	);
}
