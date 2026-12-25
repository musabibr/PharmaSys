/**
 * What the program starts with. Practice mode never gets as far as main.ts, so
 * nothing that knows the data of the shop, its network or its licence is loaded.
 */
import { isPractice } from '../../core/practice/practice-files';

if (isPractice(process.argv)) require('./practice');
else require('./main');
