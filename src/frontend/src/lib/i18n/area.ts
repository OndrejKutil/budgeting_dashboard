type SameKeys<T> = { [K in keyof T]: T[K] extends string ? string : SameKeys<T[K]> };

/** Texts of one area in both languages. A text missing in Czech, or left over in it, fails the build. */
export const area = <T extends object>(en: T, cs: SameKeys<NoInfer<T>>) => ({ en, cs });
