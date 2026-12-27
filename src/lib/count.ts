/** "3 documents", "1 folder" */
export const count = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`;
/** "412 KB" */
export const sizeText = (n: number) =>
	n < 1000 ? `${n} bytes` : n < 1e6 ? `${Math.round(n / 1000)} KB` : `${(n / 1e6).toFixed(1)} MB`;
