import bread from '../examples/bread-101.json';
import aid from '../examples/first-aid-101.json';
import music from '../examples/music-101.json';
import photo from '../examples/photo-101.json';
import photoEn from '../examples/photo-101-en.json';
import quantum from '../examples/quantum-101.json';
import { Course } from '../shared/course.ts';

/** 网站版和云端版自带的示例课，按展示的顺序，和界面同一种语言的会排到前面（ownLangFirst）。都由系统生成，领域尽量分散。本地版直接读 examples/，加了新的这里也要加，有测试把关。 */
export const samples = [photo, bread, music, aid, quantum, photoEn].map(c => Course.parse(c));
