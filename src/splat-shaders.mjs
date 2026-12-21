const camera = `
uniform vec2 size;
uniform vec3 eye, back, right, above;
uniform float focal, exposure, plane;
`

export const splatVertex = `#version 300 es
precision highp float;
precision highp int;
precision highp usampler2D;

uniform usampler2D model, harmonics, order;
uniform vec3 center;
uniform float scale, radius, focus, aperture;
uniform int terms;
uniform bool points;
${camera}
out vec2 offset;
out vec4 tint;

uvec4 fetchAt(usampler2D source, int at) {
    int width = textureSize(source, 0).x;
    return texelFetch(source, ivec2(at % width, at / width), 0);
}

vec3 coeff(int entry) {
    uvec4 value = fetchAt(harmonics, entry);
    return (vec3(value.rgb) - 128.) * (exp2(float(value.a)-128.) / 127.);
}

// Real spherical harmonics in the source coordinate system, degrees 0–3.
vec3 shade(int i, vec3 v) {
    float x=v.x, y=v.y, z=v.z;
    vec3 rgb = .5 + .282094792 * coeff(i)
        + .488602512 * (-y*coeff(i+1) + z*coeff(i+2) - x*coeff(i+3));
    if (terms >= 9) {
        rgb += 1.09254843 * (x*y*coeff(i+4) - y*z*coeff(i+5) - x*z*coeff(i+7))
            + .315391565 * (3.*z*z-1.) * coeff(i+6)
            + .546274215 * (x*x-y*y) * coeff(i+8);
    }
    if (terms == 16) {
        rgb += -.59004359 * (y*(3.*x*x-y*y)*coeff(i+9) + x*(x*x-3.*y*y)*coeff(i+15))
            + 2.89061144*x*y*z*coeff(i+10)
            - .4570458 * (5.*z*z-1.) * (y*coeff(i+11) + x*coeff(i+13))
            + .37317633*z*(5.*z*z-3.)*coeff(i+12)
            + 1.44530572*z*(x*x-y*y)*coeff(i+14);
    }
    return max(rgb, vec3(0.));
}

vec4 bytes(uint word) {
    return vec4((uvec4(word) >> uvec4(0,8,16,24)) & 255u);
}

vec3 inverseRotate(vec3 v, vec4 q) {
    return v + 2.*cross(q.yzw, cross(q.yzw,v)-q.x*v);
}

void main() {
    gl_Position = vec4(2.,2.,2.,1.);
    int rank = gl_VertexID / 6;
    int index = int(fetchAt(order,rank).r);
    int slot = 2*index;
    uvec4 a = fetchAt(model,slot);
    vec3 p = (uintBitsToFloat(a.xyz)-center)*scale - eye;
    float depth = -dot(p,back);
    bool parallelLens = plane > 0.;
    if (!parallelLens && depth <= .002) return;
    float divisor = parallelLens ? plane : depth;
    vec2 uv = vec2(dot(p,right),dot(p,above))/divisor;
    vec2 screen = focal*uv;
    if (parallelLens) uv = vec2(0.);
    uvec4 b = fetchAt(model,slot+1);
    vec4 rgba = bytes(b.z)/255.;
    if (rgba.a < .0032) return;
    const int corners[6] = int[6](0,1,2,2,1,3);
    int vertex = corners[gl_VertexID - rank*6];
    vec2 corner = vec2((vertex & 1)*2-1,(vertex >> 1)*2-1);
    if (points) {
        offset = corner;
        screen += corner * max(1.,size.y/620.) * radius;
    } else {
        // Project the rotated ellipsoid through the perspective Jacobian.
        vec4 q = normalize(bytes(b.w)-128.);
        vec3 sigma = uintBitsToFloat(uvec3(a.w,b.xy)) * (radius*scale*focal/divisor);
        vec3 dx = inverseRotate(right + back*uv.x, q)*sigma;
        vec3 dy = inverseRotate(above + back*uv.y, q)*sigma;
        float xx = dot(dx,dx)+.24, xy = dot(dx,dy), yy = dot(dy,dy)+.24;
        // Convolve the footprint with a depth-dependent blur, retaining its integral.
        float blur = min(16., aperture*.022*focal*abs((depth-focus)/divisor));
        if (blur > .01) {
            float determinant = max(.001,xx*yy-xy*xy);
            xx += blur*blur;
            yy += blur*blur;
            rgba.a *= sqrt(determinant/max(determinant,xx*yy-xy*xy));
            if (rgba.a < .0032) return;
        }
        float mid = .5*(xx+yy), spread = length(vec2(.5*(xx-yy),xy));
        vec2 direction = abs(xy) > .00001 ? normalize(vec2(mid+spread-yy,xy))
            : (xx>=yy ? vec2(1.,0.) : vec2(0.,1.));
        vec2 stddev = sqrt(clamp(vec2(mid+spread,mid-spread),.24,1048576.));
        if (any(greaterThan(abs(screen),.5*size+3.*stddev.x))) return;
        offset = corner*min(3.,sqrt(2.*log(320.*rgba.a)));
        vec2 axis = stddev * offset;
        screen += axis.x*direction + axis.y*vec2(-direction.y,direction.x);
    }
    if (terms>0) rgba.rgb = shade(int(index)*terms, parallelLens ? -back : normalize(p));
    tint = vec4(rgba.rgb*exposure,rgba.a);
    gl_Position = vec4(2.*screen/size,0.,1.);
}`

export const splatFragment = `#version 300 es
precision highp float;
in vec2 offset;
in vec4 tint;
uniform bool points;
out vec4 color;
void main() {
    float d2 = dot(offset,offset);
    if (d2 > (points ? 1. : 9.)) discard;
    float coverage = points ? 1. : tint.a * exp(-.5*d2);
    if (coverage < .003) discard;
    color = vec4(clamp(tint.rgb,0.,1.)*coverage,coverage);
}`

export const screenVertex = `#version 300 es
void main() {
    gl_Position = vec4(4*(gl_VertexID & 1)-1,4*(gl_VertexID >> 1)-1,0.,1.);
}`

// A separate horizon and reflected sea for the fictional headland.
// The option is off by default for imported scans.
export const backdrop = `#version 300 es
precision highp float;
${camera}
uniform int sky;
uniform sampler2D reflection;
uniform float tide;
out vec4 color;
float hash(vec2 p) {
    vec3 w = fract(p.xyx*vec3(.1031,.1030,.0973));
    w += dot(w,w.yzx+33.33);
    return fract((w.x+w.y)*w.z);
}
float noise(vec2 p) {
    vec2 u = fract(p), f = floor(p);
    u = u*u*(3.-2.*u);
    return mix(mix(hash(f),hash(f+vec2(1,0)),u.x),
               mix(hash(f+vec2(0,1)),hash(f+1.),u.x),u.y);
}
vec3 coast(vec3 origin, vec3 ray, vec2 st) {
    vec3 sun = normalize(vec3(-.12,.099,-1.));
    float h = abs(ray.y);
    float facing = max(0.,dot(ray,sun));
    float warmth = pow(facing,4.);
    vec3 haze = mix(vec3(.66,.71,.77), vec3(1.,.738,.492), warmth);
    vec3 zenith = mix(vec3(.12,.265,.44),vec3(.35,.46,.61),warmth);
    if (ray.y > 0. || origin.y <= tide) {
        vec3 c = mix(haze,zenith,1.-exp(-h*4.1));
        float dist = length(ray-sun);
        c += vec3(1.,.63,.31)*(.38*exp(-dist*7.) + .24*exp(-dist*32.));
        c += vec3(1.,.94,.77)*(1.-smoothstep(.017,.019,dist));
        vec2 p = ray.xz/(h+.09);
        float mist = noise(p*1.7)*.54 + noise(p*4.)*.32 + noise(p*9.)*.14;
        c = mix(c, mix(vec3(.82,.77,.8),vec3(1.,.85,.68),warmth),.48*smoothstep(.52,.78,mist)*smoothstep(0.,.16,h));
        float ridge = .004+.061*noise(ray.xz*5.)+.022*noise(ray.xz*17.)+.008*noise(ray.xz*57.)+.002*noise(ray.xz*251.);
        c = mix(c, mix(haze,vec3(.39,.38,.49),.28),.75*(1.-smoothstep(ridge-.001,ridge+.002,h)));
        float near = .041*noise(ray.xz*9.)+.008*noise(ray.xz*46.)+.003*noise(ray.xz*237.);
        c = mix(c, mix(haze,vec3(.235,.27,.373),.42),.82*(1.-smoothstep(near-.001,near+.001,h)));
        c += .078*exp(-h*186.)*vec3(1.,.85,.6);
        return c;
    }
    float depth = (origin.y-tide)/max(h,.00001);
    vec2 p = origin.xz + depth*ray.xz;
    float waves = noise(p*vec2(7.,53.))*.62 + noise(p*vec2(27.,131.))*.38;
    float chop = (waves-.5) * smoothstep(.02,.28,h);
    vec3 water = mix(vec3(.18,.37,.42),vec3(.032,.14,.195),smoothstep(.08,.43,h));
    water += .13*chop;
    water = mix(water,haze,.87*exp(-h*12.)+.03);
    float distanceToSun = length(normalize(ray.xz)-normalize(sun.xz));
    float path = exp(-distanceToSun * 11.) * exp(-abs(h-.099)*4.6);
    water += vec3(1.,.56,.25)*path*(.44+1.72*smoothstep(.54,.86,waves)*smoothstep(.008,.088,h));
    vec2 ripple = vec2(chop*.021,(waves-.5)*.038);
    vec4 mirror = texture(reflection,st+ripple);
    return water*(1.-.64*mirror.a) + mirror.rgb*vec3(.51,.56,.6);
}
void main() {
    vec2 st = gl_FragCoord.xy/size;
    vec2 p = st-.5;
    vec3 shift = right*p.x*size.x+above*p.y*size.y;
    vec3 origin = eye+shift*(plane/focal);
    vec3 ray = plane>0. ? -back : normalize(-back*focal+shift);
    vec3 shade = sky == 2 ? coast(origin,ray,st) : (sky==1 ? vec3(.884,.89,.896) : vec3(.071,.09,.117));
    color = vec4(shade*(1.-.32*dot(p,p))*exposure,1.);
}`
